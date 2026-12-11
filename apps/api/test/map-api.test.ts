import {
  DEFAULT_PALETTE,
  type MapMeta,
  type NetworkDetail,
  type NetworkList,
  type Palette,
} from '@makemywd/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestApp, resetData } from './helpers.ts'

const t = await createTestApp()
let cookie = ''
afterAll(t.close)

const WORLD = 40075016.68557849
/** Cellule (z/cx/cy) de la grille de tuiles qui contient le point. */
function cellOf(lon: number, lat: number, z: number) {
  const size = WORLD / 2 ** z / 128
  const x = (lon * WORLD) / 360
  const y = (Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * WORLD) / (2 * Math.PI)
  return `${z}/${Math.floor((x + WORLD / 2) / size)}/${Math.floor((y + WORLD / 2) / size)}`
}

const get = (path: string) => t.app.request(path, { headers: { Cookie: cookie } })

beforeAll(async () => {
  cookie = await t.login()
  await resetData(t.pool)
  await t.pool.query(
    `INSERT INTO source_file (id, filename, sha256, bytes, status, stored_path) VALUES (7, 'trajet.csv', 'x', 1, 'done', '/nonexistent')`,
  )
  const nets = [
    ['aa:00:00:00:00:01', 'Livebox-1', 3, 6, 0],
    ['aa:00:00:00:00:02', 'FreeWifi', 0, 11, 0.0001],
    ['aa:00:00:00:00:03', 'Atelier', 5, 36, 0.0002],
  ] as const
  for (const [bssid, ssid, sec, ch, d] of nets) {
    for (const k of [0, 1]) {
      await t.pool.query(
        `INSERT INTO observation (bssid, net_type, ssid, security_level, channel, frequency, rssi, seen_at, lat, lon, file_ids)
         VALUES ($1, 'wifi', $2, $3, $4, 2437, -60, $5, $6, 4.85, '{7}')`,
        [bssid, ssid, sec, ch, new Date(Date.UTC(2026, 0, 1 + k, 12)), 45.75 + d + k * 0.00001],
      )
    }
  }
  await t.pool.query(
    `SELECT recalc_networks(ARRAY['aa:00:00:00:00:01','aa:00:00:00:00:02','aa:00:00:00:00:03'])`,
  )
})

describe('API carte', () => {
  it('exige une session', async () => {
    expect((await t.app.request('/api/map/meta')).status).toBe(401)
    expect((await t.app.request('/api/networks/aa:00:00:00:00:01')).status).toBe(401)
  })

  it('métadonnées : dates, emprise, version', async () => {
    const meta = (await (await get('/api/map/meta')).json()) as MapMeta
    expect(meta).toMatchObject({
      dateMin: '2026-01-01',
      dateMax: '2026-01-02',
      networks: 3,
      individualZoom: 16,
    })
    expect(meta.bounds?.[1]).toBeCloseTo(45.75, 3)
    expect(Number(meta.version)).toBeGreaterThan(0)
  })

  it('enregistre les préférences par défaut', async () => {
    const prefs = { coloring: 'security', view: 'standard', types: ['wifi'], labels: false }
    const put = await t.app.request('/api/map/defaults', {
      method: 'PUT',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify(prefs),
    })
    expect(put.status).toBe(200)
    expect(((await (await get('/api/map/meta')).json()) as MapMeta).defaults).toEqual(prefs)
    const bad = await t.app.request('/api/map/defaults', {
      method: 'PUT',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ coloring: 'rainbow' }),
    })
    expect(bad.status).toBe(400)
  })

  it('liste les réseaux d’une cellule, filtrés et paginés', async () => {
    const cell = cellOf(4.85, 45.7501, 12)
    const all = (await (await get(`/api/networks?cell=${cell}`)).json()) as NetworkList
    expect(all.total).toBe(3)
    expect(all.items.map((n) => n.bssid)).toHaveLength(3)
    const page = (await (
      await get(`/api/networks?cell=${cell}&limit=2&offset=2`)
    ).json()) as NetworkList
    expect(page).toMatchObject({ total: 3 })
    expect(page.items).toHaveLength(1)
    const free = (await (await get(`/api/networks?cell=${cell}&freenet=1`)).json()) as NetworkList
    expect(free.total).toBe(0) // FreeWifi est commercial, pas FreeNet
    const com = (await (await get(`/api/networks?cell=${cell}&commercial=1`)).json()) as NetworkList
    expect(com.items.map((n) => n.ssid)).toEqual(['FreeWifi'])
    expect((await get(`/api/networks?cell=${cell}&ssid=%25`)).status).toBe(200)
    expect((await get('/api/networks?cell=12/abc/1')).status).toBe(400)
    expect((await get(`/api/networks?cell=${cell}&from=2026-13-01`)).status).toBe(400)
  })

  it('fiche réseau : grappes et fichiers sources', async () => {
    const res = await get('/api/networks/AA:00:00:00:00:01')
    expect(res.status).toBe(200)
    const n = (await res.json()) as NetworkDetail
    expect(n).toMatchObject({
      bssid: 'aa:00:00:00:00:01',
      ssid: 'Livebox-1',
      obsCount: 2,
      sessionCount: 1,
      geoSigma: expect.any(Number), // Wi-Fi : estimée par le signal dès la 1re observation
    })
    expect(n.clusters).toHaveLength(1)
    expect(n.files).toEqual([{ id: 7, filename: 'trajet.csv' }])
    // Classement : box Orange ; les deux autres BSSID voisins sont du même appareil.
    expect(n).toMatchObject({
      deviceClass: 'box',
      operator: 'orange',
      operatorSrc: 'ssid',
      parent: null,
    })
    expect(n.siblings.map((x) => x.ssid)).toEqual(['FreeWifi', 'Atelier'])
    expect((await get('/api/networks/ff:ff:ff:ff:ff:ff')).status).toBe(404)
  })

  it('tuiles : coordonnées et filtres validés avant Martin', async () => {
    expect((await get('/tiles/networks/3/8/1')).status).toBe(400)
    expect((await get('/tiles/networks/3/1/1?ssid=a&evil=1')).status).toBe(400)
    expect((await get('/tiles/networks/3/1/1?bssid=a%00b')).status).toBe(400)
    expect((await get('/tiles/networks/3/1/1?sec=9')).status).toBe(400)
    expect((await get('/tiles/networks/3/1/1?cls=toaster')).status).toBe(400)
    expect((await get('/tiles/catalog')).status).toBe(404)
  })

  it('import masqué : ses réseaux quittent la carte, puis reviennent', async () => {
    const put = (visible: unknown) =>
      t.app.request('/api/imports/7/visibility', {
        method: 'PUT',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ visible }),
      })
    expect((await put('non')).status).toBe(400)
    expect(await (await put(false)).json()).toEqual({ id: 7, visible: false, changed: 3 })
    const cell = cellOf(4.85, 45.75, 10)
    const list = (await (await get(`/api/networks?cell=${cell}`)).json()) as NetworkList
    expect(list.total).toBe(0)
    const files = (await (await get('/api/imports')).json()) as { mapVisible: boolean }[]
    expect(files[0]?.mapVisible).toBe(false)
    expect(await (await put(true)).json()).toEqual({ id: 7, visible: true, changed: 3 })
  })

  it('palette : valeurs par défaut, surcharges validées et fusionnées', async () => {
    const send = (body: unknown) =>
      t.app.request('/api/settings/palette', {
        method: 'PUT',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
    try {
      const def = (await (await get('/api/settings/palette')).json()) as Palette
      expect(def).toEqual(DEFAULT_PALETTE)
      expect((await send({ unknown: 'rouge' })).status).toBe(400)
      expect((await send({ security: ['#000000'] })).status).toBe(400)
      const p = (await (
        await send({ roads: { nightvision: '#ff0000' }, stats: { bar: '#00ff00' } })
      ).json()) as Palette
      expect(p.roads).toEqual({ nightvision: '#ff0000', standard: DEFAULT_PALETTE.roads.standard })
      expect(p.stats.bar).toBe('#00ff00')
      expect(p.stats.total).toBe(DEFAULT_PALETTE.stats.total)
      expect(((await (await get('/api/settings/palette')).json()) as Palette).stats.bar).toBe(
        '#00ff00',
      )
    } finally {
      await send({})
    }
  })

  it('géocodeur désactivé par défaut', async () => {
    expect((await get('/api/map/geocode?q=Lyon')).status).toBe(404)
  })
})
