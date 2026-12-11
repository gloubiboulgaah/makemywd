import { mapFilterSchema } from '@makemywd/shared'
import { Hono } from 'hono'
import { getCookie } from 'hono/cookie'
import { createMiddleware } from 'hono/factory'
import { proxy } from 'hono/proxy'
import type pg from 'pg'
import { isValidSession, SESSION_COOKIE } from './auth/session.ts'
import type { Config } from './config.ts'
import type { Db } from './db/client.ts'
import type { ImportEvents } from './events.ts'
import type { Jobs } from './jobs/queue.ts'
import { authRoutes } from './routes/auth.ts'
import { importRoutes } from './routes/imports.ts'
import { mapRoutes, networkRoutes } from './routes/map.ts'
import { settingsRoutes } from './routes/settings.ts'
import { statsRoutes } from './routes/stats.ts'
import { uploadRoutes } from './routes/uploads.ts'
import { limitJsonBodies, sameOriginWrites, securityHeaders, webApp } from './security.ts'

export type AppDeps = {
  db: Db
  pool: pg.Pool
  config: Config
  jobs: Jobs
  events: ImportEvents
}
export type AppEnv = { Variables: AppDeps }

const requireSession = createMiddleware<AppEnv>(async (c, next) => {
  if (!(await isValidSession(c.var.db, getCookie(c, SESSION_COOKIE)))) {
    return c.json({ error: 'Non authentifié' }, 401)
  }
  await next()
})

export function createApp(deps: AppDeps) {
  const app = new Hono<AppEnv>()

  app.use(async (c, next) => {
    c.set('db', deps.db)
    c.set('pool', deps.pool)
    c.set('config', deps.config)
    c.set('jobs', deps.jobs)
    c.set('events', deps.events)
    await next()
    c.header('X-Robots-Tag', 'noindex, nofollow')
  })
  app.use(securityHeaders(deps.config.BASEMAP_URL))
  app.use('/api/*', sameOriginWrites)
  app.use('/api/*', limitJsonBodies)

  app.get('/robots.txt', (c) => c.text('User-agent: *\nDisallow: /\n'))
  app.get('/api/health', (c) => c.json({ ok: true }))
  app.route('/api/auth', authRoutes)

  // Tout le reste exige une session : API et tuiles.
  app.use('/api/*', requireSession)
  app.use('/tiles/*', requireSession)

  app.get('/api/config', (c) =>
    c.json({
      basemapUrl: c.var.config.BASEMAP_URL,
      geocoderEnabled: c.var.config.GEOCODER_ENABLED,
    }),
  )

  app.route('/api/uploads', uploadRoutes)
  app.route('/api/imports', importRoutes)
  app.route('/api/map', mapRoutes)
  app.route('/api/networks', networkRoutes)
  app.route('/api/stats', statsRoutes)
  app.route('/api/settings', settingsRoutes)

  // Proxy vers Martin, jamais exposé directement (ADR-004). Le cookie n'est pas transmis.
  // Seules les tuiles réseaux passent, avec des filtres validés (ADR-021).
  app.get('/tiles/networks/:z{[0-9]{1,2}}/:x{[0-9]{1,7}}/:y{[0-9]{1,7}}', async (c) => {
    const z = Number(c.req.param('z'))
    const x = Number(c.req.param('x'))
    const y = Number(c.req.param('y'))
    if (z > 22 || x >= 2 ** z || y >= 2 ** z) return c.json({ error: 'Tuile invalide' }, 400)
    const filter = mapFilterSchema.safeParse(c.req.query())
    if (!filter.success) return c.json({ error: 'Filtres invalides' }, 400)
    const qs = new URLSearchParams(filter.data as Record<string, string>).toString()
    const res = await proxy(
      `${c.var.config.MARTIN_URL}/networks/${z}/${x}/${y}${qs ? `?${qs}` : ''}`,
      {
        headers: { 'Accept-Encoding': c.req.header('Accept-Encoding') ?? '' },
        signal: AbortSignal.timeout(c.var.config.TILE_TIMEOUT_MS),
      },
    ).catch((err: unknown) => {
      if (err instanceof DOMException && err.name === 'TimeoutError') return null
      throw err
    })
    if (!res) return c.json({ error: 'Tuile trop longue à calculer' }, 504)
    // Une URL versionnée (v = version des données) ne change jamais de contenu.
    res.headers.set(
      'Cache-Control',
      filter.data.v ? 'private, max-age=604800, immutable' : 'private, no-cache',
    )
    return res
  })

  if (deps.config.WEB_DIST_DIR) app.use(webApp(deps.config.WEB_DIST_DIR))

  app.notFound((c) => c.json({ error: 'Introuvable' }, 404))
  app.onError((err, c) => {
    console.error(err)
    return c.json({ error: 'Erreur serveur' }, 500)
  })
  return app
}
