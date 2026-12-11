import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { hash } from '@node-rs/argon2'
import { createApp } from '../src/app.ts'
import { loadConfig } from '../src/config.ts'
import { createDb } from '../src/db/client.ts'
import { listenImportEvents } from '../src/events.ts'
import { startJobs } from '../src/jobs/queue.ts'
import { loadRootEnv } from './env.ts'

export const TEST_PASSWORD = 'correct horse battery staple'

export async function createTestApp(opts: { jobs?: boolean; env?: Record<string, string> } = {}) {
  loadRootEnv()
  const url = process.env.TEST_DATABASE_URL ?? ''
  const config = loadConfig({
    ...process.env,
    DATABASE_URL: url,
    AUTH_PASSWORD_HASH: await hash(TEST_PASSWORD),
    COOKIE_SECURE: 'false',
    TRUST_PROXY: 'true',
    UPLOAD_DIR: mkdtempSync(join(tmpdir(), 'mwd-test-')),
    IMPORT_CONCURRENCY: '1',
    // Aucun appel réseau pendant les tests.
    BUILDINGS_FETCH: 'false',
    ...opts.env,
  })
  const { pool, db } = createDb(url)
  // Remise à zéro AVANT de démarrer le worker : un job laissé par un run précédent
  // (ex. recalcul en file) ne doit pas tourner pendant le TRUNCATE.
  if (opts.jobs) await resetData(pool)
  const jobs = opts.jobs
    ? await startJobs(pool, config)
    : { enqueue: async () => undefined, stop: async () => undefined }
  const events = await listenImportEvents(url)
  const app = createApp({ db, pool, config, jobs, events: events.emitter })

  /** Ouvre une session et renvoie le cookie. */
  async function login() {
    const res = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.9.9.9' },
      body: JSON.stringify({ password: TEST_PASSWORD }),
    })
    return (res.headers.get('Set-Cookie') ?? '').split(';')[0] ?? ''
  }

  async function close() {
    await jobs.stop()
    await events.stop()
    await pool.end()
  }

  return { app, pool, db, config, events: events.emitter, login, close }
}

/** Vide les données importées (jamais la base de dev : TEST_DATABASE_URL uniquement). */
export async function resetData(pool: import('pg').Pool) {
  await pool.query(
    'TRUNCATE source_file, observation, network, network_cluster, grid_cell, import_reject RESTART IDENTITY CASCADE',
  )
}
