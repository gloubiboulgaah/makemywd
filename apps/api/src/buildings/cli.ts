// pnpm data:buildings — lit les emprises des bâtiments (tuiles OpenFreeMap z14) autour des réseaux
// déjà importés, puis recalcule leur position (ADR-029). Les tuiles déjà lues ne sont pas redemandées.
// pnpm data:buildings -- --all : recalcule aussi les réseaux des tuiles déjà lues.
import { loadConfig } from '../config.ts'
import { createDb } from '../db/client.ts'
import { httpFetcher, resolveTileTemplate, syncBuildings } from './sync.ts'

const config = loadConfig()
const { pool } = createDb(config.DATABASE_URL)
try {
  const template = await resolveTileTemplate(config.BASEMAP_URL)
  let last = 0
  const r = await syncBuildings(pool, httpFetcher(template), {
    // --all : recalcule aussi les réseaux autour des tuiles déjà lues.
    recalc: process.argv.includes('--all') ? 'all' : 'new',
    onProgress(done, total) {
      if (done === total || Date.now() - last > 1000) {
        last = Date.now()
        process.stdout.write(`\rTuiles : ${done}/${total}   `)
      }
    },
  })
  process.stdout.write('\n')
  console.log(
    `${r.tiles} tuiles lues, ${r.buildings} bâtiments, ${r.recalculated} réseaux recalculés` +
      (r.failed ? `, ${r.failed} tuiles en échec (relancer la commande)` : ''),
  )
  process.exitCode = r.failed ? 1 : 0
} finally {
  await pool.end()
}
