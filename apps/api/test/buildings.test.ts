import pg from 'pg'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { type FetchTile, missingTiles, syncBuildings, type Tile } from '../src/buildings/sync.ts'
import { loadRootEnv } from './env.ts'
import { resetData } from './helpers.ts'

loadRootEnv()
const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL })
afterAll(() => pool.end())
beforeEach(async () => {
  await resetData(pool)
  await pool.query('TRUNCATE network_cluster, building, building_tile')
})

const LAT = 45.75
const LON = 4.85

function tileOf(lat: number, lon: number, z: number) {
  const n = 2 ** z
  const r = (lat * Math.PI) / 180
  return {
    x: Math.floor(((lon + 180) / 360) * n),
    y: Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n),
  }
}

async function network(bssid: string, lat: number, lon: number) {
  for (let i = 0; i < 3; i++) {
    await pool.query(
      `INSERT INTO observation (bssid, net_type, rssi, seen_at, lat, lon, file_ids)
       VALUES ($1, 'wifi', -70, $2, $3, $4, '{1}')`,
      [bssid, new Date(Date.UTC(2026, 0, 1, 10, i)), lat + i * 1e-5, lon],
    )
  }
  await pool.query('SELECT recalc_networks($1)', [[bssid]])
}

/** Tuile vectorielle synthétique (PostGIS) : une couche `building` avec un carré de 12 m. */
const fakeTile: FetchTile = async (t: Tile) => {
  const { rows } = await pool.query<{ mvt: Buffer }>(
    `SELECT ST_AsMVT(q, 'building', 4096, 'geom') AS mvt FROM (
       SELECT ST_AsMVTGeom(
                ST_Transform(ST_MakeEnvelope($4::float8, $5::float8, $4::float8 + 0.00016, $5::float8 + 0.00011, 4326), 3857),
                ST_TileEnvelope($1, $2, $3)) AS geom
     ) q WHERE geom IS NOT NULL`,
    [t.z, t.x, t.y, LON + 0.0003, LAT + 0.0002],
  )
  return rows[0]?.mvt ?? null
}

describe('bâtiments', () => {
  it('liste les tuiles z14 couvrant les réseaux, marge comprise', async () => {
    await network('cc:00:00:00:00:01', LAT, LON)
    const tiles = await missingTiles(pool)
    const t = tileOf(LAT, LON, 14)
    expect(tiles).toContainEqual({ z: 14, x: t.x, y: t.y })
    expect(tiles.length).toBeLessThanOrEqual(4)
  })

  it('enregistre les bâtiments d’une tuile, une seule fois', async () => {
    await network('cc:00:00:00:00:02', LAT, LON)
    let calls = 0
    const fetcher: FetchTile = async (t) => {
      calls++
      return fakeTile(t)
    }
    const r = await syncBuildings(pool, fetcher)
    expect(r.failed).toBe(0)
    expect(r.buildings).toBe(1)
    expect(r.recalculated).toBe(1)
    const { rows } = await pool.query<{ inside: boolean }>(
      `SELECT ST_Intersects(geom, ST_Transform(ST_SetSRID(ST_MakePoint($1, $2), 4326), 3857)) AS inside
       FROM building`,
      [LON + 0.00038, LAT + 0.00025],
    )
    expect(rows).toEqual([{ inside: true }])

    const before = calls
    const again = await syncBuildings(pool, fetcher)
    expect(calls).toBe(before)
    expect(again.tiles).toBe(0)
  })

  it('tuile en échec : ignorée, retentée au passage suivant', async () => {
    await network('cc:00:00:00:00:03', LAT, LON)
    const r = await syncBuildings(pool, async () => {
      throw new Error('hors ligne')
    })
    expect(r.failed).toBeGreaterThan(0)
    expect(r.tiles).toBe(0)
    expect((await missingTiles(pool)).length).toBe(r.failed)
  })
})
