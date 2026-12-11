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
  it('lit motifs, listes et dates ; ignore les motifs invalides', async () => {
    const { rows } = await pool.query(
      `SELECT (f).* FROM (SELECT parse_map_filter($1::json) AS f) t`,
      [
        JSON.stringify({
          ssid: '^SFR.*$\nbad(\n50%_off',
          xssid: 'guest',
          bssid: '^00:25:df',
          types: 'ble,cell,nope',
          freenet: '1',
          sec: '0,3,u',
          cls: 'box,camera',
          from: '2026-01-02',
          to: '2026-01-03',
        }),
      ],
    )
    expect(rows[0]).toMatchObject({
      ssid_in: ['^SFR.*$', '50%_off'],
      ssid_out: ['guest'],
      bssid_in: ['^00:25:df'],
      bssid_out: null,
      freenet: true,
      commercial: false,
      secs: [0, 3, -1],
      classes: ['box', 'camera'],
    })
    expect(rows[0].types).toEqual('{ble,bt,gsm,lte,wcdma,cdma,nr}')
    expect(rows[0].d_from.toISOString()).toBe('2026-01-02T00:00:00.000Z')
    expect(rows[0].d_to.toISOString()).toBe('2026-01-04T00:00:00.000Z')
  })
  it('« none » : listes vides (rien ne passe)', async () => {
    const { rows } = await pool.query(
      `SELECT (f).secs, (f).classes FROM (SELECT parse_map_filter('{"sec":"none","cls":"none"}') AS f) t`,
    )
    expect(rows[0]).toEqual({ secs: [], classes: [] })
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
    // Zooms de tuile 4, 6, 8, 12 → niveaux de cellules 5, 7, 9, 13 (pyramide 7, 7, 10, 13).
    for (const z of [4, 6, 8, 12]) {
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

  it('cellules de 16 unités (256 par tuile), alignées sur la grille de tuile', async () => {
    await addNetworks(spread)
    for (const z of [11, 14]) {
      const cells = (await tileAt(z)).cells ?? []
      expect(cells.length).toBeGreaterThan(0)
      for (const f of cells) {
        expect(f.bbox[2] - f.bbox[0]).toBe(16)
        expect(f.bbox[3] - f.bbox[1]).toBe(16)
        expect(f.bbox[0] % 16).toBe(0)
        expect(f.bbox[1] % 16).toBe(0)
      }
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
    // Tuile 10 → cellules de niveau 11. 4 réseaux scannés une fois :
    // d = log2(4) − (18 − 11), dn = log2(4) − (13 − 11), signal moyen −70 dBm.
    expect(cells[0]?.props).toMatchObject({
      n: 4,
      o: 4,
      d: -5,
      dn: 0,
      r: -70,
      q: 0,
      ch: 6,
      smin: 0,
    })
    expect(cells[0]?.props.savg).toBeCloseTo(2.7, 5)
  })

  it('au zoom individuel : toujours des cellules fines, plus un point par réseau avec SSID', async () => {
    const near = [0, 1, 2].map((i) => ({
      bssid: `aa:00:00:00:03:0${i}`,
      ssid: `Net ${i}`,
      dlon: i * 0.0002,
    }))
    await addNetworks(near)
    expect((await tileAt(15)).networks).toBeUndefined()
    // Zoom individuel abaissé à 15 (réglage), sous le zoom des carrés : cellules et points.
    await pool.query(`UPDATE app_setting SET value = '15' WHERE key = 'individual_zoom'`)
    try {
      const layers = await tileAt(15)
      expect(total(layers.cells)).toBe(3)
      for (const f of layers.cells ?? []) expect(f.bbox[2] - f.bbox[0]).toBe(16)
      const nets = layers.networks ?? []
      expect(nets.map((f) => f.props.bssid).sort()).toEqual(near.map((n) => n.bssid))
      for (const f of nets) {
        expect(f.bbox[2] - f.bbox[0]).toBe(0)
        expect(f.props).toMatchObject({ t: 'wifi', ssid: expect.any(String), o: 1 })
      }
    } finally {
      await pool.query(`UPDATE app_setting SET value = '16' WHERE key = 'individual_zoom'`)
    }
  })

  it('place_squares : sa case si elle est libre, sinon la case libre la plus proche', async () => {
    const place = async (fx: number[], fy: number[], size: number) =>
      (
        await pool.query<{ r: (number | null)[] }>('SELECT place_squares($1, $2, $3) AS r', [
          fx,
          fy,
          size,
        ])
      ).rows[0]?.r
    expect(await place([0.5], [0.5], 4)).toEqual([0])
    // Deux réseaux voulant la case 5 : le second va sur la voisine la plus proche de sa position (est).
    expect(await place([1.5, 1.9], [1.5, 1.5], 4)).toEqual([5, 6])
    // Le premier passage donne d'abord à chacun sa propre case : le déplacé ne la vole pas.
    expect(await place([1.5, 1.9, 2.5], [1.5, 1.5, 1.5], 4)).toEqual([5, 1, 6])
    // Jamais hors de la grille ; grille pleine → NULL.
    expect(await place([0.2, 0.2], [0.5, 0.5], 2)).toEqual([0, 2])
    expect(await place([0.5, 0.5, 0.5, 0.5, 0.5], [0.5, 0.5, 0.5, 0.5, 0.5], 2)).toEqual([
      0,
      1,
      2,
      3,
      null,
    ])
    expect(await place([], [], 4)).toEqual([])
  })

  it('zoom 16 et plus : un carré par réseau, tous de même taille, déplacés sur la case libre voisine', async () => {
    // 5 radios d'un même appareil (même position) et un réseau voisin à ≈ 4 m.
    const stack = [0, 1, 2, 3, 4].map((i) => ({ bssid: `aa:00:00:00:05:0${i}`, ssid: `Box ${i}` }))
    const alone = { bssid: 'aa:00:00:00:05:10', ssid: 'Seul', dlon: 0.00005, sec: 3, channel: 6 }
    await addNetworks([...stack, alone])
    for (const z of [16, 17, 20]) {
      const layers = await tileAt(z)
      expect(layers.cells).toBeUndefined()
      // Case de 4 px (32 unités) au zoom 16, la taille des cellules de niveau 16 ; 8 px (64) au-delà.
      const slot = z === 16 ? 32 : 64
      const squares = layers.squares ?? []
      expect(squares.map((f) => f.props.bssid).sort()).toEqual(
        [...stack, alone].map((n) => n.bssid).sort(),
      )
      // Le carré remplit sa case, alignée sur la tuile : pas de filet entre voisins.
      for (const f of squares) {
        expect(f.bbox[2] - f.bbox[0]).toBe(slot)
        expect(f.bbox[3] - f.bbox[1]).toBe(slot)
        expect(f.bbox[0] % slot).toBe(0)
        expect(f.bbox[1] % slot).toBe(0)
      }
      const boxes = squares.map((f) => f.bbox)
      for (const [i, a] of boxes.entries())
        for (const b of boxes.slice(i + 1))
          expect(a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1]).toBe(true)
      // Les 5 superposés : un sur sa case, les 4 autres sur les cases voisines (anneau 1).
      const cell = (f: Feature) => [Math.floor(f.bbox[0] / slot), Math.floor(f.bbox[1] / slot)]
      const st = squares.filter((f) => f.props.bssid !== alone.bssid).map(cell)
      const cx = st.map((c) => c[0] ?? 0)
      const cy = st.map((c) => c[1] ?? 0)
      expect(Math.max(...cx) - Math.min(...cx)).toBeLessThanOrEqual(2)
      expect(Math.max(...cy) - Math.min(...cy)).toBeLessThanOrEqual(2)
      // Propriétés de coloration ; dn = log2(réseaux qui visaient la même case).
      const one = squares.find((f) => f.props.bssid === alone.bssid)
      expect(one?.props).toMatchObject({ o: 1, d: -2, dn: 0, r: -70, ch: 6, smin: 3, savg: 3 })
      expect(squares.find((f) => f.props.bssid === stack[0]?.bssid)?.props.dn).toBeCloseTo(2.32, 2)
      // Un point par réseau au centre de son carré, pour le SSID et la sélection.
      const pts = layers.networks ?? []
      expect(pts).toHaveLength(6)
      for (const p of pts) {
        const sq = squares.find((f) => f.props.bssid === p.props.bssid)?.bbox ?? [0, 0, 0, 0]
        expect(p.bbox[0]).toBe((sq[0] + sq[2]) / 2)
        expect(p.bbox[1]).toBe((sq[1] + sq[3]) / 2)
      }
    }
  })

  it('densité = nombre de scans : 4 scans valent 0, chaque quadruplement +2', async () => {
    await addNetworks(
      Array.from({ length: 16 }, (_, i) => ({ bssid: 'aa:00:00:00:04:01', day: 1 + i })),
    )
    const cells = (await tileAt(15)).cells ?? []
    expect(cells).toHaveLength(1)
    expect(cells[0]?.props).toMatchObject({ n: 1, o: 16, d: 2, dn: 0 })
    // En dessous du niveau source, un point de moins par niveau.
    expect((await tileAt(12)).cells?.[0]?.props.d).toBe(-1)
  })

  it('robustesse : niveau de sécurité moins les failles WPS et TKIP', async () => {
    const r = async (level: number | null, auth: string | null) =>
      (
        await pool.query<{ r: number | null }>('SELECT network_robustness($1, $2) AS r', [
          level,
          auth,
        ])
      ).rows[0]?.r
    expect(await r(null, null)).toBeNull()
    expect(await r(0, '[ESS]')).toBe(0)
    expect(await r(1, '[WEP][WPS]')).toBe(1)
    expect(await r(3, '[WPA2-PSK-CCMP][ESS]')).toBe(3)
    expect(await r(3, '[WPA2-PSK-CCMP][WPS][ESS]')).toBe(2)
    expect(await r(3, '[WPA-PSK-TKIP][WPA2-PSK-CCMP+TKIP][WPS][ESS]')).toBe(1)
    expect(await r(2, '[WPA-PSK-TKIP][WPS]')).toBe(1)
    expect(await r(5, '[WPA3-SAE-CCMP][ESS]')).toBe(5)
  })

  it('filtres : motifs SSID / BSSID, type, chiffrement, classe, FreeNet, commercial, dates', async () => {
    await addNetworks([
      ...spread,
      { bssid: '00:25:df:00:00:01', ssid: 'Atelier', sec: 3 },
      { bssid: 'bb:00:00:00:00:01', type: 'ble', ssid: null },
      { bssid: '208_1_1_1', type: 'lte', ssid: null },
    ])
    const n = async (q: Record<string, string>) => total((await tileAt(12, q)).cells)
    expect(await n({})).toBe(43)
    expect(await n({ ssid: 'livebox' })).toBe(30)
    expect(await n({ ssid: '^livebox', xssid: '^livebox-1' })).toBe(21)
    expect(await n({ ssid: '^atelier$\n^freewifi$' })).toBe(11)
    expect(await n({ xssid: 'livebox' })).toBe(13) // les sans-SSID restent
    expect(await n({ bssid: '^00:25:DF' })).toBe(1)
    expect(await n({ bssid: '^208_1' })).toBe(1)
    expect(await n({ xbssid: '^aa:' })).toBe(3)
    // Chiffrement : Wi-Fi des niveaux listés, les autres types passent.
    expect(await n({ sec: '3' })).toBe(27)
    expect(await n({ sec: 'none' })).toBe(2)
    // Classe : FreeWifi = hotspot ; la cellule (sans classe) passe, le BLE (indéterminé) non.
    expect(await n({ cls: 'hotspot' })).toBe(11)
    expect(await n({ cls: 'box' })).toBe(31)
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
