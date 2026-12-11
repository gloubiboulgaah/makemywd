import {
  fileVisibilitySchema,
  fixedPositionSchema,
  type ImportEvent,
  type ImportFile,
} from '@makemywd/shared'
import { Hono } from 'hono'
import { streamSSE } from 'hono/streaming'
import type { AppEnv } from '../app.ts'

const SELECT_FILE = `
  SELECT id, filename, bytes::float8 AS bytes, device, status, error, progress,
         rows_total AS "rowsTotal", rows_accepted AS "rowsAccepted",
         rows_rejected AS "rowsRejected", rows_duplicate AS "rowsDuplicate",
         rejects_by_reason AS "rejectsByReason", new_networks AS "newNetworks",
         updated_networks AS "updatedNetworks", parse_ms AS "parseMs", recalc_ms AS "recalcMs",
         rows_per_sec AS "rowsPerSec", uploaded_at AS "uploadedAt", finished_at AS "finishedAt",
         fixed_lat AS "fixedLat", fixed_lon AS "fixedLon", map_visible AS "mapVisible"
  FROM source_file`

const idParam = (raw: string) => {
  const id = Number(raw)
  return Number.isInteger(id) && id > 0 ? id : null
}

const csvCell = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`

export const importRoutes = new Hono<AppEnv>()
  .get('/', async (c) => {
    const { rows } = await c.var.pool.query<ImportFile>(`${SELECT_FILE} ORDER BY id DESC`)
    return c.json(rows)
  })
  .get('/summary', async (c) => {
    const { rows } = await c.var.pool.query(`
      SELECT (SELECT count(*) FROM source_file)::int AS files,
             (SELECT count(*) FROM observation)::int AS observations,
             (SELECT count(*) FROM network)::int AS networks`)
    return c.json(rows[0])
  })
  .get('/events', (c) =>
    streamSSE(c, async (stream) => {
      const events = c.var.events
      const queue: ImportEvent[] = []
      let wake: (() => void) | null = null
      const onEvent = (e: ImportEvent) => {
        queue.push(e)
        wake?.()
      }
      events.on('event', onEvent)
      stream.onAbort(() => {
        events.off('event', onEvent)
        wake?.()
      })
      await stream.writeSSE({ event: 'ready', data: '{}' })
      while (!stream.aborted) {
        const next = queue.shift()
        if (next) {
          await stream.writeSSE({ event: 'import', data: JSON.stringify(next) })
          continue
        }
        // Battement de cœur toutes les 25 s pour garder la connexion ouverte derrière les proxys.
        await new Promise<void>((r) => {
          wake = r
          setTimeout(r, 25_000)
        })
        wake = null
        if (queue.length === 0 && !stream.aborted)
          await stream.writeSSE({ event: 'ping', data: '' })
      }
      events.off('event', onEvent)
    }),
  )
  .get('/:id/rejects', async (c) => {
    const id = idParam(c.req.param('id'))
    if (!id) return c.json({ error: 'Identifiant invalide' }, 400)
    const file = await c.var.pool.query<{ filename: string }>(
      'SELECT filename FROM source_file WHERE id = $1',
      [id],
    )
    if (!file.rows[0]) return c.json({ error: 'Introuvable' }, 404)
    const { rows } = await c.var.pool.query<{ line_no: number; reason: string; raw: string }>(
      'SELECT line_no, reason, raw FROM import_reject WHERE file_id = $1 ORDER BY line_no',
      [id],
    )
    const body = [
      'ligne,motif,contenu',
      ...rows.map((r) => `${r.line_no},${r.reason},${csvCell(r.raw)}`),
    ]
    const base = file.rows[0].filename.replace(/[^\w.-]+/g, '_')
    c.header('Content-Type', 'text/csv; charset=utf-8')
    c.header('Content-Disposition', `attachment; filename="rejets-${base}.csv"`)
    return c.body(`${body.join('\n')}\n`)
  })
  .delete('/:id', async (c) => {
    const id = idParam(c.req.param('id'))
    if (!id) return c.json({ error: 'Identifiant invalide' }, 400)
    const { rowCount } = await c.var.pool.query(
      `UPDATE source_file SET status = 'deleting' WHERE id = $1 AND status IN ('done', 'error')`,
      [id],
    )
    if (!rowCount) return c.json({ error: 'Fichier introuvable ou en cours de traitement' }, 409)
    await c.var.jobs.enqueue({ kind: 'delete', fileId: id })
    return c.json({ id }, 202)
  })
  .post('/:id/recalc', async (c) => {
    const id = idParam(c.req.param('id'))
    if (!id) return c.json({ error: 'Identifiant invalide' }, 400)
    const { rowCount } = await c.var.pool.query(
      `SELECT 1 FROM source_file WHERE id = $1 AND status = 'done'`,
      [id],
    )
    if (!rowCount) return c.json({ error: 'Fichier introuvable ou pas encore importé' }, 409)
    await c.var.jobs.enqueue({ kind: 'recalc', fileId: id })
    return c.json({ id }, 202)
  })
  // Position fixe (ADR-031) : les mesures du fichier sont replacées à cet endroit, puis recalcul.
  .put('/:id/fixed-position', async (c) => {
    const id = idParam(c.req.param('id'))
    if (!id) return c.json({ error: 'Identifiant invalide' }, 400)
    const body = fixedPositionSchema.safeParse(await c.req.json().catch(() => undefined))
    if (!body.success) return c.json({ error: 'Position invalide' }, 400)
    const { rowCount } = await c.var.pool.query(
      `UPDATE source_file SET fixed_lat = $2, fixed_lon = $3 WHERE id = $1 AND status = 'done'`,
      [id, body.data?.lat ?? null, body.data?.lon ?? null],
    )
    if (!rowCount) return c.json({ error: 'Fichier introuvable ou pas encore importé' }, 409)
    await c.var.jobs.enqueue({ kind: 'recalc', fileId: id })
    return c.json({ id }, 202)
  })
  // Affiche ou masque sur la carte les réseaux vus seulement dans ce fichier (ADR-040).
  .put('/:id/visibility', async (c) => {
    const id = idParam(c.req.param('id'))
    if (!id) return c.json({ error: 'Identifiant invalide' }, 400)
    const body = fileVisibilitySchema.safeParse(await c.req.json().catch(() => undefined))
    if (!body.success) return c.json({ error: 'Visibilité invalide' }, 400)
    const file = await c.var.pool.query(
      `SELECT 1 FROM source_file WHERE id = $1 AND status = 'done'`,
      [id],
    )
    if (!file.rowCount) return c.json({ error: 'Fichier introuvable ou pas encore importé' }, 409)
    const { rows } = await c.var.pool.query<{ k: number }>(
      'SELECT set_file_visibility($1, $2) AS k',
      [id, body.data.visible],
    )
    return c.json({ id, visible: body.data.visible, changed: rows[0]?.k ?? 0 })
  })
