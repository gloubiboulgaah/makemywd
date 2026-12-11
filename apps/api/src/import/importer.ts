import { createReadStream } from 'node:fs'
import { rm } from 'node:fs/promises'
import type { DeviceInfo, ImportEvent, RejectReason } from '@makemywd/shared'
import type pg from 'pg'
import { from as copyFrom } from 'pg-copy-streams'
import { toCopyLine } from './copy.ts'
import { notifyImport } from './notify.ts'
import { parseWigleCsv } from './parse.ts'

export type ImportOptions = {
  maxAccuracyM: number
  maxDecompressedBytes: number
  /** Rejets conservés ligne par ligne pour le rapport (au-delà : seulement comptés). */
  maxStoredRejects?: number
  /** Taille des lots de recalcul des réseaux. */
  recalcBatch?: number
}

const PROGRESS_EVERY_MS = 400

type FileRow = { id: number; stored_path: string; bytes: string }

async function emit(pool: pg.Pool, id: number, patch: Omit<ImportEvent, 'id'>) {
  await pool.query(
    `UPDATE source_file SET status = $2, progress = $3, rows_total = $4, rows_accepted = $5,
       rows_rejected = $6, rows_per_sec = $7, error = $8 WHERE id = $1`,
    [
      id,
      patch.status,
      patch.progress,
      patch.rowsTotal,
      patch.rowsAccepted,
      patch.rowsRejected,
      patch.rowsPerSec,
      patch.error,
    ],
  )
  await notifyImport(pool, { id, ...patch })
}

/** Recalcule les réseaux par lots ; renvoie les compteurs cumulés. */
async function recalc(client: pg.PoolClient, bssids: string[], batch: number) {
  const total = { inserted: 0, updated: 0, deleted: 0 }
  for (let i = 0; i < bssids.length; i += batch) {
    const { rows } = await client.query<{ inserted: number; updated: number; deleted: number }>(
      'SELECT * FROM recalc_networks($1)',
      [bssids.slice(i, i + batch)],
    )
    const r = rows[0]
    if (r) {
      total.inserted += r.inserted
      total.updated += r.updated
      total.deleted += r.deleted
    }
  }
  return total
}

/**
 * Importe un fichier enregistré : parse en flux → COPY dans une table temporaire →
 * insertion dédoublonnée → recalcul des réseaux touchés. Tout est dans une transaction :
 * un échec ou un redémarrage ne laisse rien à moitié importé.
 */
export async function importFile(pool: pg.Pool, fileId: number, opts: ImportOptions) {
  const { rows } = await pool.query<FileRow>(
    'SELECT id, stored_path, bytes FROM source_file WHERE id = $1',
    [fileId],
  )
  const file = rows[0]
  if (!file) return
  const totalBytes = Number(file.bytes) || 1
  const maxStored = opts.maxStoredRejects ?? 1000
  const started = Date.now()

  let bytesRead = 0
  let accepted = 0
  let rejected = 0
  let device: DeviceInfo = {}
  const byReason: Partial<Record<RejectReason, number>> = {}
  const stored: { line: number; reason: string; raw: string }[] = []
  const rate = () => Math.round(((accepted + rejected) * 1000) / Math.max(Date.now() - started, 1))
  const progress = (status: 'parsing' | 'recalc', progress: number) =>
    emit(pool, fileId, {
      status,
      progress,
      rowsTotal: accepted + rejected,
      rowsAccepted: accepted,
      rowsRejected: rejected,
      rowsPerSec: rate(),
      error: null,
    })

  await pool.query(
    `UPDATE source_file SET status = 'parsing', started_at = now(), error = NULL, progress = 0
     WHERE id = $1`,
    [fileId],
  )
  await progress('parsing', 0)

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query(`
      CREATE TEMP TABLE staging (
        bssid text, net_type net_type, ssid text, auth_mode text, security_level smallint,
        seen_at timestamptz, channel integer, frequency integer, rssi smallint,
        lat double precision, lon double precision, alt real, accuracy real
      ) ON COMMIT DROP`)

    const copy = client.query(copyFrom('COPY staging FROM STDIN (FORMAT csv)'))
    const copyDone = new Promise<void>((resolve, reject) => {
      copy.on('finish', resolve)
      copy.on('error', reject)
    })
    copyDone.catch(() => undefined) // évite un rejet non géré si le parseur échoue avant la fin
    let lastTick = Date.now()
    const events = parseWigleCsv(createReadStream(file.stored_path), {
      maxAccuracyM: opts.maxAccuracyM,
      maxDecompressedBytes: opts.maxDecompressedBytes,
      onBytes: (n) => {
        bytesRead = n
      },
    })
    for await (const e of events) {
      if (e.kind === 'device') device = e.device
      else if (e.kind === 'reject') {
        rejected++
        byReason[e.reason] = (byReason[e.reason] ?? 0) + 1
        if (stored.length < maxStored) stored.push({ line: e.line, reason: e.reason, raw: e.raw })
      } else {
        accepted++
        if (!copy.write(toCopyLine(e.row))) {
          await new Promise<void>((r) => copy.once('drain', () => r()))
        }
      }
      if (Date.now() - lastTick > PROGRESS_EVERY_MS) {
        lastTick = Date.now()
        await progress('parsing', Math.min(bytesRead / totalBytes, 0.99))
      }
    }
    copy.end()
    await copyDone
    const parseMs = Date.now() - started
    await progress('recalc', 1)

    const inserted = await client.query<{ inserted: string }>(
      `WITH ins AS (
         INSERT INTO observation (bssid, net_type, ssid, auth_mode, security_level, seen_at,
                                  channel, frequency, rssi, lat, lon, alt, accuracy, file_ids)
         SELECT DISTINCT ON (bssid, seen_at, lat, lon)
                bssid, net_type, ssid, auth_mode, security_level, seen_at,
                channel, frequency, rssi, lat, lon, alt, accuracy, ARRAY[$1::integer]
         FROM staging
         ORDER BY bssid, seen_at, lat, lon, rssi DESC
         ON CONFLICT ON CONSTRAINT observation_dedup DO UPDATE
           SET file_ids = CASE WHEN $1 = ANY (observation.file_ids) THEN observation.file_ids
                               ELSE observation.file_ids || $1 END
         RETURNING (xmax = 0) AS is_new
       )
       SELECT count(*) FILTER (WHERE is_new) AS inserted FROM ins`,
      [fileId],
    )
    const duplicates = accepted - Number(inserted.rows[0]?.inserted ?? 0)

    if (stored.length > 0) {
      await client.query(
        `INSERT INTO import_reject (file_id, line_no, reason, raw)
         SELECT $1, * FROM unnest($2::integer[], $3::text[], $4::text[])`,
        [fileId, stored.map((r) => r.line), stored.map((r) => r.reason), stored.map((r) => r.raw)],
      )
    }

    const recalcStart = Date.now()
    // Points GPS douteux (sauts, incohérence avec les réseaux repères) : ADR-032.
    await client.query('SELECT check_gps($1)', [fileId])
    const bssids = await client.query<{ bssid: string }>('SELECT DISTINCT bssid FROM staging')
    const counts = await recalc(
      client,
      bssids.rows.map((r) => r.bssid),
      opts.recalcBatch ?? 5000,
    )

    await client.query(
      `UPDATE source_file SET status = 'done', progress = 1, device = $2, rows_total = $3,
         rows_accepted = $4, rows_rejected = $5, rows_duplicate = $6, rejects_by_reason = $7,
         new_networks = $8, updated_networks = $9, parse_ms = $10, recalc_ms = $11,
         rows_per_sec = $12, finished_at = now(), error = NULL
       WHERE id = $1`,
      [
        fileId,
        JSON.stringify(device),
        accepted + rejected,
        accepted,
        rejected,
        duplicates,
        JSON.stringify(byReason),
        counts.inserted,
        counts.updated,
        parseMs,
        Date.now() - recalcStart,
        Math.round(((accepted + rejected) * 1000) / Math.max(parseMs, 1)),
      ],
    )
    await client.query('COMMIT')
    await notifyImport(pool, {
      id: fileId,
      status: 'done',
      progress: 1,
      rowsTotal: accepted + rejected,
      rowsAccepted: accepted,
      rowsRejected: rejected,
      rowsPerSec: rate(),
      error: null,
    })
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined)
    const message = e instanceof Error ? e.message : String(e)
    await emit(pool, fileId, {
      status: 'error',
      progress: 0,
      rowsTotal: accepted + rejected,
      rowsAccepted: accepted,
      rowsRejected: rejected,
      rowsPerSec: null,
      error: message,
    })
  } finally {
    client.release()
  }
}

/** Bssid observés par un fichier. */
async function fileBssids(client: pg.PoolClient, fileId: number) {
  const { rows } = await client.query<{ bssid: string }>(
    'SELECT DISTINCT bssid FROM observation WHERE file_ids @> ARRAY[$1::integer]',
    [fileId],
  )
  return rows.map((r) => r.bssid)
}

/** Supprime un fichier : retire son id des observations, supprime les orphelines, recalcule. */
export async function deleteFile(pool: pg.Pool, fileId: number, recalcBatch = 5000) {
  const client = await pool.connect()
  let storedPath: string | undefined
  try {
    await client.query('BEGIN')
    const file = await client.query<{ stored_path: string }>(
      'SELECT stored_path FROM source_file WHERE id = $1 FOR UPDATE',
      [fileId],
    )
    storedPath = file.rows[0]?.stored_path
    if (!storedPath) {
      await client.query('ROLLBACK')
      return
    }
    const bssids = await fileBssids(client, fileId)
    await client.query(
      `UPDATE observation SET file_ids = array_remove(file_ids, $1)
       WHERE file_ids @> ARRAY[$1::integer]`,
      [fileId],
    )
    await client.query(`DELETE FROM observation WHERE file_ids = '{}'`)
    await recalc(client, bssids, recalcBatch)
    await client.query('DELETE FROM source_file WHERE id = $1', [fileId])
    await client.query('COMMIT')
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw e
  } finally {
    client.release()
  }
  await rm(storedPath, { force: true })
  await notifyImport(pool, {
    id: fileId,
    status: 'deleting',
    progress: 1,
    rowsTotal: 0,
    rowsAccepted: 0,
    rowsRejected: 0,
    rowsPerSec: null,
    error: null,
    deleted: true,
  })
}

/** Recalcule les réseaux observés par un fichier (bouton « recalculer »). */
export async function recalcFile(pool: pg.Pool, fileId: number, recalcBatch = 5000) {
  const client = await pool.connect()
  try {
    const started = Date.now()
    await client.query('BEGIN')
    await client.query('SELECT check_gps($1)', [fileId])
    await recalc(client, await fileBssids(client, fileId), recalcBatch)
    await client.query('UPDATE source_file SET recalc_ms = $2 WHERE id = $1', [
      fileId,
      Date.now() - started,
    ])
    await client.query('COMMIT')
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw e
  } finally {
    client.release()
  }
}
