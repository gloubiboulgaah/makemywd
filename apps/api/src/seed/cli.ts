// pnpm db:seed:synthetic [--files 3] [--networks 2000] [--steps 2000] [--seed 42] [--import]
// Écrit des CSV 100 % synthétiques dans data/synthetic/ (ignoré par Git). Avec --import, les met
// en file d'import (l'API en cours d'exécution les traite).
import { createHash } from 'node:crypto'
import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { gzipSync } from 'node:zlib'
import { loadConfig } from '../config.ts'
import { createDb } from '../db/client.ts'
import { startJobs } from '../jobs/queue.ts'
import { DEFAULT_BBOX, generateCsv, makeNetworks } from './synthetic.ts'

const { values } = parseArgs({
  options: {
    files: { type: 'string', default: '3' },
    networks: { type: 'string', default: '2000' },
    steps: { type: 'string', default: '2000' },
    seed: { type: 'string', default: '42' },
    import: { type: 'boolean', default: false },
  },
})

const root = resolve(import.meta.dirname, '../../../..')
const outDir = join(root, 'data', 'synthetic')
await mkdir(outDir, { recursive: true })

const seed = Number(values.seed)
const networks = makeNetworks(seed, Number(values.networks), DEFAULT_BBOX)
const paths: { path: string; name: string; bytes: number; sha256: string }[] = []
for (let i = 0; i < Number(values.files); i++) {
  const csv = generateCsv({
    seed: seed + i + 1,
    steps: Number(values.steps),
    networks,
    bbox: DEFAULT_BBOX,
    edgeCases: i === 0,
    start: new Date(Date.UTC(2026, 0, 10 + i, 9)),
    device: i % 2 ? 'Biscuit' : 'GhostESP',
  })
  const gz = i % 3 === 2
  const content = gz ? gzipSync(csv) : Buffer.from(csv)
  const name = `synthetic-${seed}-${i + 1}.csv${gz ? '.gz' : ''}`
  const path = join(outDir, name)
  await writeFile(path, content)
  paths.push({
    path,
    name,
    bytes: content.length,
    sha256: createHash('sha256').update(content).digest('hex'),
  })
  console.log(`${name}  ${(content.length / 1024).toFixed(0)} Ko`)
}

if (values.import) {
  const config = loadConfig()
  const { pool } = createDb(config.DATABASE_URL)
  const jobs = await startJobs(pool, config, { work: false })
  const uploadDir = resolve(root, 'apps/api', config.UPLOAD_DIR)
  await mkdir(uploadDir, { recursive: true })
  for (const f of paths) {
    const stored = join(uploadDir, `${f.sha256}${f.name.endsWith('.gz') ? '.csv.gz' : '.csv'}`)
    await copyFile(f.path, stored)
    const { rows } = await pool.query<{ id: number }>(
      `INSERT INTO source_file (filename, sha256, bytes, stored_path) VALUES ($1, $2, $3, $4)
       ON CONFLICT (sha256) DO NOTHING RETURNING id`,
      [f.name, f.sha256, f.bytes, stored],
    )
    if (rows[0]) await jobs.enqueue({ kind: 'import', fileId: rows[0].id })
    console.log(rows[0] ? `→ en file : ${f.name}` : `→ déjà importé : ${f.name}`)
  }
  await jobs.stop()
  await pool.end()
}
