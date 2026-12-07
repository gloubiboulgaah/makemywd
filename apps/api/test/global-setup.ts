import { runMigrations } from '../src/db/migrate.ts'
import { loadRootEnv } from './env.ts'

export default async function setup() {
  loadRootEnv()
  const url = process.env.TEST_DATABASE_URL
  if (!url) throw new Error('TEST_DATABASE_URL manquant (.env)')
  await runMigrations(url)
}
