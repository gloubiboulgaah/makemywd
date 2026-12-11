import { z } from 'zod'

const bool = z.enum(['true', 'false']).transform((v) => v === 'true')

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_HOST: z.string().default('127.0.0.1'),
  API_PORT: z.coerce.number().int().default(3000),
  DATABASE_URL: z.string().url(),
  MARTIN_URL: z.string().url().default('http://127.0.0.1:3001'),
  AUTH_PASSWORD_HASH: z
    .string()
    .startsWith('$argon2id$', 'AUTH_PASSWORD_HASH doit être un hash argon2id'),
  SESSION_TTL_DAYS: z.coerce.number().int().positive().default(30),
  COOKIE_SECURE: bool.default(true),
  TRUST_PROXY: bool.default(false),
  UPLOAD_DIR: z.string().default('./uploads'),
  UPLOAD_MAX_MB: z.coerce.number().positive().default(500),
  GZIP_MAX_MB: z.coerce.number().positive().default(2000),
  IMPORT_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(1),
  GPS_MAX_ACCURACY_M: z.coerce.number().positive().default(50),
  BASEMAP_URL: z.string().url().default('https://tiles.openfreemap.org/planet'),
  // Après chaque import : lit les bâtiments des tuiles du fond autour des nouveaux réseaux (ADR-029).
  BUILDINGS_FETCH: bool.default(true),
  GEOCODER_ENABLED: bool.default(false),
  // Front construit (apps/web/dist) servi par l'API : une seule origine, CSP sur la page (ADR-043).
  // Vide en dev (Vite sert le front).
  WEB_DIST_DIR: z.string().optional(),
  // Délai maximal d'une tuile demandée à Martin.
  TILE_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
  GEOCODER_URL: z.string().url().default('https://nominatim.openstreetmap.org'),
  // Fuseau des statistiques (« aujourd'hui », jours des séries).
  STATS_TZ: z
    .string()
    .default('Europe/Paris')
    .refine((tz) => {
      try {
        new Intl.DateTimeFormat('fr', { timeZone: tz })
        return true
      } catch {
        return false
      }
    }, 'fuseau horaire IANA inconnu'),
})

export type Config = z.infer<typeof envSchema>

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = envSchema.safeParse(env)
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`)
    throw new Error(`Configuration invalide (.env) :\n${issues.join('\n')}`)
  }
  return parsed.data
}
