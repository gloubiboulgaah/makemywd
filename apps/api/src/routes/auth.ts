import { getConnInfo } from '@hono/node-server/conninfo'
import { loginSchema } from '@makemywd/shared'
import { verify } from '@node-rs/argon2'
import { type Context, Hono } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import type { AppEnv } from '../app.ts'
import { createRateLimiter, createVerifyQueue, ipKey, verifySpacingMs } from '../auth/rate-limit.ts'
import { createSession, deleteSession, isValidSession, SESSION_COOKIE } from '../auth/session.ts'

const WINDOW_MS = 15 * 60_000
/** Blocage dur : 5 échecs par IP (IPv6 par /64). */
const perIp = createRateLimiter(5, WINDOW_MS)
/** Échecs tous clients confondus (borné à 30 : l'espacement sature avant). */
const failures = createRateLimiter(30, WINDOW_MS)
/** Vérifications sérialisées et espacées : débit global plafonné, sans verrouiller le compte. */
const verifyQueue = createVerifyQueue(() => verifySpacingMs(failures.count('all')))

/**
 * IP du client. Derrière un reverse proxy de confiance (TRUST_PROXY), on prend l'entrée la plus
 * à DROITE de X-Forwarded-For : c'est celle ajoutée par notre proxy ; celles de gauche sont
 * fournies par le client et falsifiables.
 */
function clientIp(c: Context<AppEnv>): string {
  if (c.var.config.TRUST_PROXY) {
    const forwarded = c.req.header('X-Forwarded-For')?.split(',').at(-1)?.trim()
    if (forwarded) return forwarded
  }
  try {
    return getConnInfo(c).remote.address ?? 'unknown'
  } catch {
    return 'unknown'
  }
}

export const authRoutes = new Hono<AppEnv>()
  .post('/login', async (c) => {
    const { db, config } = c.var
    const ip = ipKey(clientIp(c))
    const body = loginSchema.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.json({ error: 'Requête invalide' }, 400)

    // Réservation synchrone avant la vérification asynchrone (pas de course entre requêtes).
    const wait = perIp.consume(ip)
    if (wait > 0) {
      c.header('Retry-After', String(wait))
      return c.json({ error: 'Trop de tentatives, réessaie plus tard.' }, 429)
    }

    const password = body.data.password
    const pending = verifyQueue.run(ip, async () => {
      const ok = await verify(config.AUTH_PASSWORD_HASH, password).catch(() => false)
      if (!ok) failures.consume('all')
      return ok
    })
    if (!pending) {
      c.header('Retry-After', '5')
      return c.json({ error: 'Serveur occupé, réessaie dans quelques secondes.' }, 503)
    }
    if (!(await pending)) return c.json({ error: 'Mot de passe incorrect' }, 401)
    perIp.reset(ip)
    const { token, expiresAt } = await createSession(db, config.SESSION_TTL_DAYS)
    setCookie(c, SESSION_COOKIE, token, {
      httpOnly: true,
      secure: config.COOKIE_SECURE,
      sameSite: 'Strict',
      path: '/',
      expires: expiresAt,
    })
    return c.json({ authenticated: true })
  })
  .post('/logout', async (c) => {
    await deleteSession(c.var.db, getCookie(c, SESSION_COOKIE))
    deleteCookie(c, SESSION_COOKIE, { path: '/' })
    return c.json({ authenticated: false })
  })
  .get('/me', async (c) =>
    c.json({ authenticated: await isValidSession(c.var.db, getCookie(c, SESSION_COOKIE)) }),
  )
