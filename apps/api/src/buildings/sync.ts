import { VectorTile } from '@mapbox/vector-tile'
import { PbfReader } from 'pbf'
import type pg from 'pg'

/**
 * Emprises des bâtiments autour des réseaux (ADR-029) : lues dans la couche `building` des tuiles
 * vectorielles OpenFreeMap au zoom 14 (le plus détaillé), les mêmes que celles du fond de carte.
 * Seules les tuiles couvrant des réseaux sont demandées, une seule fois chacune.
 */
export const BUILDING_ZOOM = 14
/** Marge autour d'un réseau : rayon de recherche de position + portée du poids bâtiment. */
const MARGIN_M = 160

export type Tile = { z: number; x: number; y: number }
export type FetchTile = (t: Tile) => Promise<Uint8Array | null>

/** Tuiles z14 couvrant les réseaux (± marge) et jamais lues. */
export async function missingTiles(pool: pg.Pool): Promise<Tile[]> {
  const { rows } = await pool.query<Tile>(
    `WITH corners AS (
       SELECT n.lat + s.dy * $2::float8 / 110574.0 AS lat,
              n.lon + s.dx * $2::float8 / (111320.0 * cos(radians(n.lat))) AS lon
       FROM network n
       CROSS JOIN (VALUES (-1, -1), (-1, 1), (1, -1), (1, 1)) AS s(dx, dy)
       WHERE n.lat BETWEEN -85 AND 85
     ),
     tiles AS (
       SELECT DISTINCT
         floor((lon + 180) / 360 * (1 << $1::int))::integer AS x,
         floor((1 - ln(tan(radians(lat)) + 1 / cos(radians(lat))) / pi()) / 2 * (1 << $1::int))::integer AS y
       FROM corners
     )
     SELECT $1::integer AS z, t.x, t.y FROM tiles t
     WHERE NOT EXISTS (
       SELECT 1 FROM building_tile b WHERE b.z = $1::int AND b.x = t.x AND b.y = t.y
     )
     ORDER BY t.x, t.y`,
    [BUILDING_ZOOM, MARGIN_M],
  )
  return rows
}

/** Géométries GeoJSON (WGS84) des bâtiments d'une tuile vectorielle. */
export function decodeBuildings(buf: Uint8Array, t: Tile): string[] {
  const layer = new VectorTile(new PbfReader(buf)).layers.building
  if (!layer) return []
  const out: string[] = []
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i)
    if (f.type !== 3) continue
    out.push(JSON.stringify(f.toGeoJSON(t.x, t.y, t.z).geometry))
  }
  return out
}

/** Remplace les bâtiments d'une tuile (découpés à son emprise : pas de doublon entre tuiles). */
export async function storeTile(pool: pg.Pool, t: Tile, geojson: string[]) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query('DELETE FROM building WHERE z = $1 AND x = $2 AND y = $3', [t.z, t.x, t.y])
    const { rowCount } = await client.query(
      // Les tuiles fusionnent les bâtiments voisins en multipolygones (jusqu'à des milliers de
      // parties) : on les éclate, sinon chaque calcul de distance parcourt tout un quartier.
      `INSERT INTO building (z, x, y, geom)
       SELECT $1, $2, $3, d.geom FROM (
         SELECT ST_ClipByBox2D(
                  ST_Transform(ST_SetSRID(ST_GeomFromGeoJSON(j), 4326), 3857),
                  ST_TileEnvelope($1, $2, $3)) AS g
         FROM unnest($4::text[]) AS j
       ) s
       CROSS JOIN LATERAL ST_Dump(s.g) AS d
       WHERE s.g IS NOT NULL AND GeometryType(d.geom) = 'POLYGON' AND NOT ST_IsEmpty(d.geom)`,
      [t.z, t.x, t.y, geojson],
    )
    await client.query(
      `INSERT INTO building_tile (z, x, y, buildings) VALUES ($1, $2, $3, $4)
       ON CONFLICT (z, x, y) DO UPDATE SET buildings = EXCLUDED.buildings, fetched_at = now()`,
      [t.z, t.x, t.y, rowCount ?? 0],
    )
    await client.query('COMMIT')
    return rowCount ?? 0
  } catch (e) {
    await client.query('ROLLBACK')
    throw e
  } finally {
    client.release()
  }
}

/** Réseaux dont la position peut dépendre des tuiles données. */
export async function bssidsNearTiles(pool: pg.Pool, tiles: Tile[]): Promise<string[]> {
  if (!tiles.length) return []
  const { rows } = await pool.query<{ bssid: string }>(
    `SELECT DISTINCT n.bssid
     FROM unnest($1::int[], $2::int[], $3::int[]) AS t(z, x, y)
     JOIN network n ON n.geom && ST_Expand(ST_TileEnvelope(t.z, t.x, t.y), $4)
     ORDER BY n.bssid`,
    [tiles.map((t) => t.z), tiles.map((t) => t.x), tiles.map((t) => t.y), MARGIN_M * 2],
  )
  return rows.map((r) => r.bssid)
}

/** Recalcule les réseaux donnés par lots (position, grille, version des données). */
export async function recalcBssids(pool: pg.Pool, bssids: string[], batch = 5000) {
  for (let i = 0; i < bssids.length; i += batch) {
    await pool.query('SELECT recalc_networks($1)', [bssids.slice(i, i + batch)])
  }
}

/** Adresse des tuiles à partir de la TileJSON du fond (BASEMAP_URL). */
export async function resolveTileTemplate(basemapUrl: string): Promise<string> {
  const res = await fetch(basemapUrl, { signal: AbortSignal.timeout(20_000) })
  if (!res.ok) throw new Error(`TileJSON ${basemapUrl} : HTTP ${res.status}`)
  const json = (await res.json()) as { tiles?: string[] }
  const tpl = json.tiles?.[0]
  if (!tpl) throw new Error(`TileJSON ${basemapUrl} : aucune adresse de tuile`)
  return tpl
}

/** Téléchargeur HTTP : 404/204 = tuile vide ; 2 nouvelles tentatives sur erreur réseau ou 5xx. */
export function httpFetcher(template: string): FetchTile {
  return async ({ z, x, y }) => {
    const url = template
      .replace('{z}', String(z))
      .replace('{x}', String(x))
      .replace('{y}', String(y))
    let last: unknown
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch(url, {
          headers: { 'User-Agent': 'MakemyWD' },
          signal: AbortSignal.timeout(30_000),
        })
        if (res.status === 404 || res.status === 204) return null
        if (res.ok) return new Uint8Array(await res.arrayBuffer())
        last = new Error(`HTTP ${res.status}`)
        if (res.status < 500) break
      } catch (e) {
        last = e
      }
      await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)))
    }
    throw new Error(`tuile ${z}/${x}/${y} : ${String(last)}`)
  }
}

export type SyncResult = { tiles: number; buildings: number; failed: number; recalculated: number }

/**
 * Lit les tuiles manquantes (4 en parallèle), enregistre leurs bâtiments, puis recalcule les
 * réseaux concernés. Une tuile en échec est ignorée (retentée au prochain passage).
 */
export async function syncBuildings(
  pool: pg.Pool,
  fetchTile: FetchTile,
  opts: {
    concurrency?: number
    recalc?: 'new' | 'all'
    onProgress?: (done: number, total: number) => void
  } = {},
): Promise<SyncResult> {
  const tiles = await missingTiles(pool)
  const done: Tile[] = []
  let buildings = 0
  let failed = 0
  let next = 0
  const worker = async () => {
    while (next < tiles.length) {
      const t = tiles[next++] as Tile
      try {
        const buf = await fetchTile(t)
        const n = await storeTile(pool, t, buf ? decodeBuildings(buf, t) : [])
        buildings += n
        done.push(t)
      } catch (e) {
        failed++
        console.warn('[bâtiments]', e instanceof Error ? e.message : e)
      }
      opts.onProgress?.(done.length + failed, tiles.length)
    }
  }
  await Promise.all(Array.from({ length: opts.concurrency ?? 4 }, worker))
  if (done.length) await pool.query('ANALYZE building')
  // `all` : reprend aussi les réseaux des tuiles lues lors d'un passage interrompu.
  const recalcTiles =
    opts.recalc === 'all'
      ? await pool.query<Tile>('SELECT z, x, y FROM building_tile').then((r) => r.rows)
      : done
  const bssids = await bssidsNearTiles(pool, recalcTiles)
  await recalcBssids(pool, bssids)
  return { tiles: done.length, buildings, failed, recalculated: bssids.length }
}
