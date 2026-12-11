import {
  type GeocodeResult,
  type MapMeta,
  type MapState,
  mapFilterSchema,
  mapStateSchema,
  type NetworkDetail,
  type NetworkList,
} from '@makemywd/shared'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from '../app.ts'

const WORLD = 40075016.68557849
const HALF = WORLD / 2

const cellSchema = z
  .string()
  .regex(/^\d{1,2}\/\d{1,10}\/\d{1,10}$/)
  .transform((s) => s.split('/').map(Number) as [number, number, number])
  .refine(([z, cx, cy]) => z <= 22 && cx < 2 ** z * 128 && cy < 2 ** z * 128)

/** Réseaux d'une cellule z/cx/cy ($2, $3 = coin sud-ouest, $4 = côté, en Web Mercator), filtres en $1. */
const CELL_FROM = `
  FROM network n, parse_map_filter($1::json) f,
       (SELECT $2::float8 AS x0, $3::float8 AS y0, $4::float8 AS side) b
  WHERE n.geom && ST_MakeEnvelope(b.x0, b.y0, b.x0 + b.side, b.y0 + b.side, 3857)
    AND ST_X(n.geom) >= b.x0 AND ST_X(n.geom) < b.x0 + b.side
    AND ST_Y(n.geom) >= b.y0 AND ST_Y(n.geom) < b.y0 + b.side
    AND map_filter_match(f, n)`

const listQuerySchema = mapFilterSchema.omit({ v: true }).extend({
  cell: cellSchema,
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
  limit: z.coerce.number().int().min(1).max(200).default(50),
})

export const mapRoutes = new Hono<AppEnv>()
  .get('/meta', async (c) => {
    const pool = c.var.pool
    const [stats, settings] = await Promise.all([
      pool.query(`
        SELECT to_char(min(first_seen) AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS dmin,
               to_char(max(last_seen) AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS dmax,
               min(lon) AS w, min(lat) AS s, max(lon) AS e, max(lat) AS n, count(*)::int AS networks
        FROM network`),
      pool.query<{ key: string; value: unknown }>(
        `SELECT key, value FROM app_setting WHERE key IN ('data_version', 'individual_zoom', 'map_defaults')`,
      ),
    ])
    const s = stats.rows[0]
    const setting = (k: string) => settings.rows.find((r) => r.key === k)?.value
    const defaults = mapStateSchema.safeParse(setting('map_defaults'))
    const meta: MapMeta = {
      dateMin: s.dmin,
      dateMax: s.dmax,
      bounds: s.networks > 0 ? [s.w, s.s, s.e, s.n] : null,
      networks: s.networks,
      version: String(setting('data_version') ?? 0),
      individualZoom: Number(setting('individual_zoom') ?? 16),
      defaults: defaults.success ? defaults.data : {},
      basemapUrl: c.var.config.BASEMAP_URL,
      geocoderEnabled: c.var.config.GEOCODER_ENABLED,
    }
    return c.json(meta)
  })
  .put('/defaults', async (c) => {
    const parsed = mapStateSchema.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return c.json({ error: 'Préférences invalides' }, 400)
    const value: MapState = parsed.data
    await c.var.pool.query(
      `INSERT INTO app_setting (key, value) VALUES ('map_defaults', $1)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [JSON.stringify(value)],
    )
    return c.json(value)
  })
  .get('/geocode', async (c) => {
    const { GEOCODER_ENABLED, GEOCODER_URL } = c.var.config
    if (!GEOCODER_ENABLED) return c.json({ error: 'Géocodeur désactivé' }, 404)
    const q = z.string().trim().min(2).max(200).safeParse(c.req.query('q'))
    if (!q.success) return c.json({ error: 'Recherche invalide' }, 400)
    const url = new URL('/search', GEOCODER_URL)
    url.search = new URLSearchParams({ format: 'jsonv2', limit: '6', q: q.data }).toString()
    const res = await fetch(url, {
      headers: { 'User-Agent': 'MakemyWD/1.0 (outil privé)', 'Accept-Language': 'fr' },
      signal: AbortSignal.timeout(6000),
    }).catch(() => null)
    if (!res?.ok) return c.json({ error: 'Géocodeur indisponible' }, 502)
    const body = (await res.json()) as {
      display_name: string
      lat: string
      lon: string
      boundingbox?: [string, string, string, string]
    }[]
    const results: GeocodeResult[] = body.map((r) => ({
      label: r.display_name,
      lat: Number(r.lat),
      lon: Number(r.lon),
      bbox: r.boundingbox
        ? [
            Number(r.boundingbox[2]),
            Number(r.boundingbox[0]),
            Number(r.boundingbox[3]),
            Number(r.boundingbox[1]),
          ]
        : null,
    }))
    return c.json(results)
  })

export const networkRoutes = new Hono<AppEnv>()
  // Réseaux d'une cellule agrégée (z/cx/cy, mêmes coordonnées que les tuiles), filtres de la carte.
  .get('/', async (c) => {
    const parsed = listQuerySchema.safeParse(c.req.query())
    if (!parsed.success) return c.json({ error: 'Paramètres invalides' }, 400)
    const { cell, offset, limit, ...filter } = parsed.data
    const [z, cx, cy] = cell
    const size = WORLD / 2 ** z / 128
    const params = [JSON.stringify(filter), cx * size - HALF, cy * size - HALF, size]
    const { rows } = await c.var.pool.query(
      `SELECT n.bssid, n.ssid, n.net_type AS "netType", n.security_level AS "securityLevel",
              n.device_class AS "deviceClass", n.channel, n.qos, n.last_seen AS "lastSeen", count(*) OVER ()::int AS total
       ${CELL_FROM}
       ORDER BY n.last_seen DESC, n.bssid
       LIMIT $5 OFFSET $6`,
      [...params, limit, offset],
    )
    const list: NetworkList = {
      total: rows[0]?.total ?? 0,
      items: rows.map(({ total: _total, ...r }) => r),
    }
    if (rows.length === 0 && offset > 0) {
      const { rows: count } = await c.var.pool.query(
        `SELECT count(*)::int AS n ${CELL_FROM}`,
        params,
      )
      list.total = count[0]?.n ?? 0
    }
    return c.json(list)
  })
  .get('/:bssid', async (c) => {
    const bssid = c.req.param('bssid').toLowerCase()
    const { rows } = await c.var.pool.query(
      `SELECT n.bssid, n.net_type AS "netType", n.ssid, n.auth_mode AS "authMode",
              n.security_level AS "securityLevel", n.robustness, n.channel, n.frequency, n.best_rssi AS "bestRssi",
              n.qos, n.obs_count AS "obsCount", n.session_count AS "sessionCount", n.day_count AS "dayCount",
              n.first_seen AS "firstSeen", n.last_seen AS "lastSeen", n.lat, n.lon,
              n.geo_sigma AS "geoSigma",
              n.oui_vendor AS "ouiVendor", n.mac_kind AS "macKind", n.moved, n.is_commercial AS "isCommercial",
              n.vendor_guess AS "vendorGuess", n.vendor_guess_src AS "vendorGuessSrc",
              n.device_class AS "deviceClass", n.operator, n.operator_src AS "operatorSrc",
              (SELECT json_build_object('bssid', p.bssid, 'ssid', p.ssid) FROM network p
               WHERE p.bssid = n.parent_bssid) AS parent,
              coalesce((SELECT json_agg(json_build_object('bssid', x.bssid, 'ssid', x.ssid,
                  'securityLevel', x.security_level) ORDER BY x.bssid)
                FROM network x
                WHERE n.net_type = 'wifi' AND x.net_type = 'wifi'
                  AND mac_device_key(x.bssid) = mac_device_key(n.bssid)
                  AND mac_same_device(x.bssid, n.bssid) AND ST_DWithin(x.geom, n.geom, 600)), '[]') AS siblings,
              (SELECT name FROM admin_area WHERE level = 'commune' AND code = n.commune_code) AS commune,
              (SELECT name FROM admin_area WHERE level = 'department' AND code = n.department_code) AS department,
              coalesce((SELECT json_agg(json_build_object(
                  'clusterNo', k.cluster_no, 'lat', k.lat, 'lon', k.lon, 'obsCount', k.obs_count,
                  'firstSeen', k.first_seen, 'lastSeen', k.last_seen, 'isBest', k.is_best) ORDER BY k.cluster_no)
                FROM network_cluster k WHERE k.bssid = n.bssid), '[]') AS clusters,
              coalesce((SELECT json_agg(json_build_object('id', s.id, 'filename', s.filename) ORDER BY s.id)
                FROM source_file s
                WHERE s.id IN (SELECT DISTINCT unnest(o.file_ids) FROM observation o WHERE o.bssid = n.bssid)),
                '[]') AS files
       FROM network n WHERE n.bssid = $1`,
      [bssid],
    )
    const detail = rows[0] as NetworkDetail | undefined
    return detail ? c.json(detail) : c.json({ error: 'Réseau introuvable' }, 404)
  })
