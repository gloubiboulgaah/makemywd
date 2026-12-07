import { VectorTile } from '@mapbox/vector-tile'
import { PbfReader } from 'pbf'
import pg from 'pg'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { loadRootEnv } from './env.ts'
import { resetData } from './helpers.ts'

loadRootEnv()
const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL })
afterAll(() => pool.end())
beforeEach(() => resetData(pool))

const LAT0 = 45.75
const LON0 = 4.85

/** Tuile (x, y) contenant le point au zoom z. */
function tileOf(lon: number, lat: number, z: number) {
  const n = 2 ** z
  const r = (lat * Math.PI) / 180
  return {
    x: Math.floor(((lon + 180) / 360) * n),
    y: Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n),
  }
}

type Net = {
  bssid: string
  ssid?: string | null
  type?: string
  sec?: number | null
  channel?: number | null
  dlat?: number
  dlon?: number
  day?: number
  rssi?: number
}

async function addNetworks(list: Net[]) {
  for (const n of list) {
    await pool.query(
      `INSERT INTO observation (bssid, net_type, ssid, security_level, channel, rssi, seen_at, lat, lon, file_ids)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, '{1}')`,
      [
        n.bssid,
        n.type ?? 'wifi',
        n.ssid ?? null,
        n.sec ?? null,
        n.channel ?? null,
        n.rssi ?? -70,
        new Date(Date.UTC(2026, 0, n.day ?? 1, 12)),
        LAT0 + (n.dlat ?? 0),
        LON0 + (n.dlon ?? 0),
      ],
    )
  }
  await pool.query('SELECT recalc_networks($1)', [[...new Set(list.map((n) => n.bssid))]])
}

type Feature = { props: Record<string, unknown>; bbox: [number, number, number, number] }

async function tile(z: number, x: number, y: number, query: Record<string, string> = {}) {
  const { rows } = await pool.query<{ t: Buffer | null }>(
    'SELECT networks_tile($1, $2, $3, $4) AS t',
    [z, x, y, JSON.stringify(query)],
  )
  const vt = new VectorTile(new PbfReader(rows[0]?.t ?? Buffer.alloc(0)))
  const layers: Record<string, Feature[]> = {}
  for (const [name, layer] of Object.entries(vt.layers)) {
    layers[name] = Array.from({ length: layer.length }, (_, i) => {
      const f = layer.feature(i)
      const ring = f.loadGeometry().flat()
      const xs = ring.map((p) => p.x)
      const ys = ring.map((p) => p.y)
      return {
        props: f.properties,
        bbox: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
      }
    })
  }
  return layers
}

async function tileAt(z: number, query: Record<string, string> = {}) {
  const { x, y } = tileOf(LON0, LAT0, z)
  return tile(z, x, y, query)
}

const total = (fs: Feature[] = []) => fs.reduce((s, f) => s + Number(f.props.n), 0)

describe('parse_map_filter', () => {
  it('normalise et échappe les filtres', async () => {
    const { rows } = await pool.query(
      `SELECT (f).* FROM (SELECT parse_map_filter($1::json) AS f) t`,
      [
        JSON.stringify({
          ssid: ' 50%_off ',
          bssid: '00-25-DF',
          types: 'ble,cell,nope',
          freenet: '1',
          from: '2026-01-02',
          to: '2026-01-03',
        }),
      ],
    )
    expect(rows[0]).toMatchObject({
      ssid_pat: '%50\\%\\_off%',
      bssid_pat: '00:25:df%',
      freenet: true,
      commercial: false,
    })
    expect(rows[0].types).toEqual('{ble,bt,gsm,lte,wcdma,cdma,nr}')
    expect(rows[0].d_from.toISOString()).toBe('2026-01-02T00:00:00.000Z')
    expect(rows[0].d_to.toISOString()).toBe('2026-01-04T00:00:00.000Z')
  })
})

describe('networks_tile', () => {
  const spread: Net[] = Array.from({ length: 40 }, (_, i) => ({
    bssid: `aa:00:00:00:01:${i.toString(16).padStart(2, '0')}`,
    ssid: i % 4 === 0 ? 'FreeWifi' : `Livebox-${i}`,
    sec: i % 4 === 0 ? 0 : i % 5 === 0 ? 0 : 3,
    channel: i % 2 ? 6 : 11,
    dlat: (i % 7) * 0.002,
    dlon: Math.floor(i / 7) * 0.002,
    day: 1 + (i % 3),
  }))

  it('grille pré-agrégée et agrégation à la volée donnent les mêmes cellules', async () => {
    await addNetworks(spread)
    for (const z of [5, 8, 11, 13]) {
      const grid = (await tileAt(z)).cells ?? []
      const live = (await tileAt(z, { from: '2000-01-01' })).cells ?? []
      expect(total(grid)).toBe(40)
      // Le canal dominant d'une cellule fusionnée est approché par celui de sa sous-cellule la plus
      // peuplée (ADR-021) : comparé à part, il doit seulement être un canal présent.
      const key = (f: Feature) => f.bbox.join(',')
      const sort = (fs: Feature[]) =>
        [...fs]
          .sort((a, b) => key(a).localeCompare(key(b)))
          .map((f) => [key(f), { ...f.props, ch: undefined }])
      expect(sort(grid)).toEqual(sort(live))
      for (const f of grid) expect([6, 11]).toContain(f.props.ch)
    }
  })

  it('cellules de 32 unités (128 par tuile), alignées sur la grille de tuile', async () => {
    await addNetworks(spread)
    for (const f of (await tileAt(13)).cells ?? []) {
      expect(f.bbox[2] - f.bbox[0]).toBe(32)
      expect(f.bbox[3] - f.bbox[1]).toBe(32)
      expect(f.bbox[0] % 32).toBe(0)
      expect(f.bbox[1] % 32).toBe(0)
    }
  })

  it('agrégats d’une cellule : comptage, QoS moyen, canal dominant, sécurité min et moyenne', async () => {
    await addNetworks([
      { bssid: 'aa:00:00:00:02:01', channel: 6, sec: 0 },
      { bssid: 'aa:00:00:00:02:02', channel: 6, sec: 3 },
      { bssid: 'aa:00:00:00:02:03', channel: 11, sec: 5 },
      { bssid: 'aa:00:00:00:02:04', type: 'ble', channel: null, sec: null },
    ])
    const cells = (await tileAt(10)).cells ?? []
    expect(cells).toHaveLength(1)
    expect(cells[0]?.props).toMatchObject({ n: 4, q: 0, ch: 6, smin: 0, d: -1 })
    expect(cells[0]?.props.savg).toBeCloseTo(2.7, 5)
  })

  it('au zoom individuel : un carré de 8 px par réseau avec SSID', async () => {
    const near = [0, 1, 2].map((i) => ({
      bssid: `aa:00:00:00:03:0${i}`,
      ssid: `Net ${i}`,
      dlon: i * 0.0002,
    }))
    await addNetworks(near)
    const layers = await tileAt(16)
    expect(layers.cells).toBeUndefined()
    const nets = layers.networks ?? []
    expect(nets.map((f) => f.props.bssid).sort()).toEqual(near.map((n) => n.bssid))
    for (const f of nets) {
      expect(f.bbox[2] - f.bbox[0]).toBe(64)
      expect(f.props).toMatchObject({ t: 'wifi', ssid: expect.any(String), q: expect.any(Number) })
    }
  })

  it('filtres : SSID partiel, préfixe BSSID, type, FreeNet, commercial, dates', async () => {
    await addNetworks([
      ...spread,
      { bssid: '00:25:df:00:00:01', ssid: 'Atelier', sec: 3 },
      { bssid: 'bb:00:00:00:00:01', type: 'ble', ssid: null },
      { bssid: '208_1_1_1', type: 'lte', ssid: null },
    ])
    const n = async (q: Record<string, string>) => total((await tileAt(12, q)).cells)
    expect(await n({})).toBe(43)
    expect(await n({ ssid: 'livebox' })).toBe(30)
    expect(await n({ bssid: '00-25-DF' })).toBe(1)
    expect(await n({ bssid: '208_1' })).toBe(1)
    expect(await n({ types: 'ble' })).toBe(1)
    expect(await n({ types: 'wifi,cell' })).toBe(42)
    expect(await n({ commercial: '1' })).toBe(10) // FreeWifi
    expect(await n({ freenet: '1' })).toBe(6) // ouverts hors FreeWifi : i % 5 == 0 et i % 4 != 0 → 5, 10, 15, 25, 30, 35
    expect(await n({ from: '2026-01-03' })).toBe(13)
    expect(await n({ to: '2026-01-01' })).toBe(17)
  })

  it('la grille incrémentale reste identique à une reconstruction complète', async () => {
    await addNetworks(spread)
    // Le réseau 0 « déménage » : nouvelles observations, plus fortes, à 2 km.
    await addNetworks(
      [0, 1, 2].map((i) => ({
        bssid: spread[0]?.bssid ?? '',
        dlat: 0.02,
        dlon: i * 0.0001,
        rssi: -30,
        day: 20,
      })),
    )
    await pool.query(`DELETE FROM observation WHERE bssid = $1`, [spread[1]?.bssid])
    await pool.query('SELECT recalc_networks($1)', [[spread[1]?.bssid]])
    const q = 'SELECT * FROM grid_cell ORDER BY z, cx, cy, grp'
    const incremental = (await pool.query(q)).rows
    await pool.query('SELECT rebuild_grid()')
    expect((await pool.query(q)).rows).toEqual(incremental)
    expect(incremental.filter((r) => r.z === 13).reduce((s, r) => s + r.n, 0)).toBe(39)
  })
})
