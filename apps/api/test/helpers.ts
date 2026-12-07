import { hash } from '@node-rs/argon2'
import { createApp } from '../src/app.ts'
import { loadConfig } from '../src/config.ts'
import { createDb } from '../src/db/client.ts'
import { loadRootEnv } from './env.ts'

export const TEST_PASSWORD = 'correct horse battery staple'

export async function createTestApp() {
  loadRootEnv()
  const url = process.env.TEST_DATABASE_URL ?? ''
  const config = loadConfig({
    ...process.env,
    DATABASE_URL: url,
    AUTH_PASSWORD_HASH: await hash(TEST_PASSWORD),
    COOKIE_SECURE: 'false',
    TRUST_PROXY: 'true',
  })
  const { pool, db } = createDb(url)
  return { app: createApp({ db, config }), pool, db }
}
