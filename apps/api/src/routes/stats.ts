import { Hono } from 'hono'
import type { AppEnv } from '../app.ts'
import {
  bleStats,
  classStats,
  deviceStats,
  generalStats,
  geoStats,
  processingStats,
  radioStats,
  ssidStats,
  timeline,
} from '../stats/queries.ts'

// Un point d'entrée par onglet de /stats (SPEC §4.2) ; le fuseau vient de STATS_TZ.
export const statsRoutes = new Hono<AppEnv>()
  .get('/general', async (c) => c.json(await generalStats(c.var.pool, c.var.config.STATS_TZ)))
  .get('/timeline', async (c) => c.json(await timeline(c.var.pool, c.var.config.STATS_TZ)))
  .get('/ssids', async (c) => c.json(await ssidStats(c.var.pool)))
  .get('/classes', async (c) => c.json(await classStats(c.var.pool)))
  .get('/ble', async (c) => c.json(await bleStats(c.var.pool, c.var.config.STATS_TZ)))
  .get('/radio', async (c) => c.json(await radioStats(c.var.pool)))
  .get('/geo', async (c) => c.json(await geoStats(c.var.pool)))
  .get('/devices', async (c) => c.json(await deviceStats(c.var.pool)))
  .get('/processing', async (c) => c.json(await processingStats(c.var.pool)))
