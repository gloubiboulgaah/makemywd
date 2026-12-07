import { Hono } from 'hono'
import { getCookie } from 'hono/cookie'
import { createMiddleware } from 'hono/factory'
import { proxy } from 'hono/proxy'
import { secureHeaders } from 'hono/secure-headers'
import type pg from 'pg'
import { isValidSession, SESSION_COOKIE } from './auth/session.ts'
import type { Config } from './config.ts'
import type { Db } from './db/client.ts'
import type { ImportEvents } from './events.ts'
import type { Jobs } from './jobs/queue.ts'
import { authRoutes } from './routes/auth.ts'
import { importRoutes } from './routes/imports.ts'
import { uploadRoutes } from './routes/uploads.ts'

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
  app.use(secureHeaders({ crossOriginResourcePolicy: 'same-origin' }))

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

  // Proxy vers Martin, jamais exposé directement (ADR-004). Le cookie n'est pas transmis.
  app.get('/tiles/*', (c) => {
    const url = new URL(c.req.url)
    const target = `${c.var.config.MARTIN_URL}${url.pathname.slice('/tiles'.length)}${url.search}`
    return proxy(target, { headers: { 'Accept-Encoding': c.req.header('Accept-Encoding') ?? '' } })
  })

  app.notFound((c) => c.json({ error: 'Introuvable' }, 404))
  app.onError((err, c) => {
    console.error(err)
    return c.json({ error: 'Erreur serveur' }, 500)
  })
  return app
}
