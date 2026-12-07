import { serve } from '@hono/node-server'
import { createApp } from './app.ts'
import { loadConfig } from './config.ts'
import { createDb } from './db/client.ts'
import { runMigrations } from './db/migrate.ts'

const config = loadConfig()
await runMigrations(config.DATABASE_URL)
const { pool, db } = createDb(config.DATABASE_URL)
const app = createApp({ db, config })

const server = serve(
  { fetch: app.fetch, port: config.API_PORT, hostname: config.API_HOST },
  (info) => console.log(`API prête sur http://${config.API_HOST}:${info.port}`),
)

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close()
    void pool.end().then(() => process.exit(0))
  })
}
