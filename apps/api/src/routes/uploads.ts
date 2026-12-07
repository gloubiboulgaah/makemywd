import { createHash, randomBytes } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, rename, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { Hono } from 'hono'
import type { AppEnv } from '../app.ts'

const NAME_RE = /\.(csv|csv\.gz|gz)$/i

class UploadError extends Error {
  readonly status: 400 | 413 | 415
  constructor(status: 400 | 413 | 415, message: string) {
    super(message)
    this.status = status
  }
}

/** Le début du fichier doit être du gzip ou un CSV texte (pas d'octet nul). */
function checkMagic(head: Buffer) {
  if (head[0] === 0x1f && head[1] === 0x8b) return '.csv.gz'
  const text = head.subarray(0, 4096)
  if (text.includes(0)) throw new UploadError(415, 'Fichier binaire : CSV ou CSV gzip attendu')
  return '.csv'
}

/**
 * PUT /api/uploads?name=… — corps brut écrit en flux sur disque (ADR-005), SHA-256 au fil de l'eau,
 * taille bornée. Un fichier déjà importé (même hash) est refusé (409).
 */
export const uploadRoutes = new Hono<AppEnv>().put('/', async (c) => {
  const { config, pool, jobs } = c.var
  const name = (c.req.query('name') ?? '').trim().slice(0, 255)
  if (!NAME_RE.test(name)) return c.json({ error: 'Extension attendue : .csv ou .csv.gz' }, 400)
  const max = config.UPLOAD_MAX_MB * 1024 * 1024
  if (Number(c.req.header('Content-Length') ?? 0) > max) {
    return c.json({ error: `Fichier trop gros (max ${config.UPLOAD_MAX_MB} Mo)` }, 413)
  }
  const body = c.req.raw.body
  if (!body) return c.json({ error: 'Corps vide' }, 400)

  const dir = resolve(config.UPLOAD_DIR)
  await mkdir(dir, { recursive: true })
  const tmp = join(dir, `.tmp-${randomBytes(8).toString('hex')}`)
  const hash = createHash('sha256')
  let size = 0
  let ext = ''
  const meter = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      try {
        if (size === 0) ext = checkMagic(chunk)
        size += chunk.length
        if (size > max)
          throw new UploadError(413, `Fichier trop gros (max ${config.UPLOAD_MAX_MB} Mo)`)
        hash.update(chunk)
        cb(null, chunk)
      } catch (e) {
        cb(e as Error)
      }
    },
  })

  try {
    await pipeline(Readable.fromWeb(body as never), meter, createWriteStream(tmp))
    if (size === 0) throw new UploadError(400, 'Fichier vide')
  } catch (e) {
    await rm(tmp, { force: true })
    if (e instanceof UploadError) return c.json({ error: e.message }, e.status)
    throw e
  }

  const sha256 = hash.digest('hex')
  const existing = await pool.query<{ id: number; filename: string }>(
    'SELECT id, filename FROM source_file WHERE sha256 = $1',
    [sha256],
  )
  if (existing.rows[0]) {
    await rm(tmp, { force: true })
    return c.json(
      { error: `Déjà importé (${existing.rows[0].filename})`, existingId: existing.rows[0].id },
      409,
    )
  }

  const stored = join(dir, `${sha256}${ext}`)
  await rename(tmp, stored)
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO source_file (filename, sha256, bytes, stored_path) VALUES ($1, $2, $3, $4)
     RETURNING id`,
    [name, sha256, size, stored],
  )
  const id = rows[0]?.id as number
  await jobs.enqueue({ kind: 'import', fileId: id })
  return c.json({ id }, 201)
})
