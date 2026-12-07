import { serve } from '@hono/node-server'
import { createApp } from './app.ts'
import { loadConfig } from './config.ts'
import { createDb } from './db/client.ts'
import { runMigrations } from './db/migrate.ts'
import { listenImportEvents } from './events.ts'
import { startJobs } from './jobs/queue.ts'

const config = loadConfig()
await runMigrations(config.DATABASE_URL)
const { pool, db } = createDb(config.DATABASE_URL)
const jobs = await startJobs(pool, config)
const events = await listenImportEvents(config.DATABASE_URL)
const app = createApp({ db, pool, config, jobs, events: events.emitter })

const server = serve(
  { fetch: app.fetch, port: config.API_PORT, hostname: config.API_HOST },
  (info) => console.log(`API prête sur http://${config.API_HOST}:${info.port}`),
)

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close()
    void Promise.all([jobs.stop(), events.stop()])
      .then(() => pool.end())
      .finally(() => process.exit(0))
  })
}
