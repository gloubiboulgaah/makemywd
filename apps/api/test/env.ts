import { existsSync } from 'node:fs'

/** Charge le .env racine s'il existe (absent en CI, où les variables viennent du workflow). */
export function loadRootEnv() {
  const path = new URL('../../../.env', import.meta.url).pathname
  if (existsSync(path)) process.loadEnvFile(path)
}
