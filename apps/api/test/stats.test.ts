import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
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
} from '../src/stats/queries.ts'
import { loadRootEnv } from './env.ts'
import { createTestApp, resetData } from './helpers.ts'

loadRootEnv()
const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL })
const TZ = 'Europe/Paris'
const LAT0 = 45.75
const LON0 = 4.85

/** Midi local il y a k jours, dans le fuseau des statistiques (robuste aux changements d'heure). */
const DAY = `((now() AT TIME ZONE '${TZ}')::date - $1::int + time '12:00') AT TIME ZONE '${TZ}'`

type Obs = {
  bssid: string
  type?: string
  ssid?: string | null
  sec?: number | null
  ch?: number | null
  freq?: number | null
  daysAgo: number
  dlon?: number
  count?: number
}

async function file(
  id: number,
  daysAgo: number,
  status: string,
  device: object,
  extra: { rows?: number; rejects?: object; newNetworks?: number } = {},
) {
  await pool.query(
    `INSERT INTO source_file (id, filename, sha256, bytes, stored_path, device, status, uploaded_at,
                              rows_accepted, rejects_by_reason, new_networks, rows_per_sec, recalc_ms)
     VALUES ($2, $3, $4, 100, '/dev/null', $5, $6, ${DAY}, $7, $8, $9, 1000, 20)`,
    [
      daysAgo,
      id,
      `f${id}.csv`,
      `sha${id}`,
      JSON.stringify(device),
      status,
      extra.rows ?? 0,
      JSON.stringify(extra.rejects ?? {}),
      extra.newNetworks ?? 0,
    ],
  )
}

async function observe(o: Obs) {
  for (let i = 0; i < (o.count ?? 1); i++) {
    await pool.query(
      `INSERT INTO observation (bssid, net_type, ssid, security_level, channel, frequency, rssi, seen_at,
                                lat, lon, file_ids)
       VALUES ($2, $3, $4, $5, $6, $7, -60, ${DAY} + make_interval(mins => $10), $8, $9, '{1}')`,
      [
        o.daysAgo,
        o.bssid,
        o.type ?? 'wifi',
        o.ssid ?? null,
        o.sec ?? null,
        o.ch ?? null,
        o.freq ?? null,
        LAT0,
        LON0 + (o.dlon ?? 0),
        i,
      ],
    )
  }
}

const GHOST = {
  appRelease: 'GhostESP 1.4',
  brand: 'Espressif',
  model: 'Marauder',
  board: 'esp32',
  release: '1.4.0',
}
const PIXEL = { appRelease: 'WiGLE 2.70', brand: 'Google', model: 'Pixel 8', release: '15' }

const NETWORKS: Obs[] = [
  // Wi-Fi : A et B partagent un SSID de box ; A a 3 observations.
  {
    bssid: '00:11:22:00:00:01',
    ssid: 'Livebox-1A2B',
    sec: 3,
    ch: 6,
    freq: 2437,
    daysAgo: 0,
    count: 3,
  },
  { bssid: '00:11:22:00:00:02', ssid: 'Livebox-1A2B', sec: 3, ch: 6, freq: 2437, daysAgo: 1 },
  { bssid: '04:00:00:00:00:03', ssid: 'Maison', sec: 0, ch: 11, freq: 2462, daysAgo: 2 },
  { bssid: '08:00:00:00:00:04', ssid: null, sec: 5, ch: 36, freq: 5180, daysAgo: 2 },
  { bssid: 'da:00:00:00:00:55', ssid: 'freebox_ABC123', sec: 1, ch: 36, freq: 5180, daysAgo: 4 },
  { bssid: '0c:00:00:00:00:06', ssid: 'TP-Link_1234', sec: 2, ch: 6, freq: 2437, daysAgo: 2 },
  { bssid: '10:00:00:00:00:07', ssid: 'Six', sec: null, ch: 5, freq: 5975, daysAgo: 2 },
  // BLE (constructeur connu) et une cellule LTE hors de toute zone administrative.
  { bssid: '00:11:22:aa:bb:cc', type: 'ble', daysAgo: 1 },
  { bssid: '208_1_1_1', type: 'lte', daysAgo: 1, dlon: 5 },
]

beforeAll(async () => {
  await resetData(pool)
  await pool.query('TRUNCATE oui, admin_area')
  await file(1, 0, 'done', GHOST, {
    rows: 10,
    rejects: { bad_rssi: 2, missing_coords: 1 },
    newNetworks: 4,
  })
  await file(2, 1, 'done', GHOST, { rows: 5, rejects: { bad_rssi: 3 }, newNetworks: 2 })
  await file(3, 2, 'done', PIXEL, { rows: 7, newNetworks: 1 })
  await file(4, 0, 'queued', PIXEL)
  await file(5, 0, 'error', PIXEL)
  await pool.query(`INSERT INTO oui (prefix, registry, vendor) VALUES ('001122', 'MA-L', 'Acme')`)
  const square = (half: number) =>
    `ST_Multi(ST_Transform(ST_MakeEnvelope(${LON0 - half}, ${LAT0 - half}, ${LON0 + half}, ${LAT0 + half}, 4326), 3857))`
  await pool.query(`INSERT INTO admin_area (level, code, name, geom) VALUES
    ('country', 'FR', 'France', ${square(1)}),
    ('region', '84', 'Auvergne-Rhône-Alpes', ${square(0.5)}),
    ('department', '69', 'Rhône', ${square(0.2)}),
    ('commune', '69123', 'Lyon', ${square(0.05)})`)
  for (const n of NETWORKS) await observe(n)
  await pool.query('SELECT recalc_networks($1)', [NETWORKS.map((n) => n.bssid)])
})

afterAll(async () => {
  await pool.query('TRUNCATE oui, admin_area')
  await resetData(pool)
  await pool.end()
})

describe('statistiques', () => {
  it('Général : compteurs, SSID par défaut, nouveaux du jour, fichiers', async () => {
    const g = await generalStats(pool, TZ)
    expect(g).toMatchObject({
      timeZone: TZ,
      wifi: 7,
      wifiLocated: 7,
      wifiObservations: 9,
      bt: 1,
      btLocated: 1,
      cells: 1,
      cellsLocated: 1,
      // Livebox-1A2B ×2, freebox_ABC123, TP-Link_1234 ; « Maison » et « Six » n'en sont pas.
      defaultSsid: 4,
      newToday: 1,
      newTodayLocated: 1,
      newYesterdayLocated: 1,
      filesDone: 3,
      filesToday: 1,
      files1DayAgo: 1,
      files2DaysAgo: 1,
      filesQueued: 1,
      // Ouvert (Maison, 0) et WEP (freebox, 1) ; WPA sans WPS reste à 2.
      fragile: 2,
    })
    expect(g.lastImport).not.toBeNull()
    expect(g.today).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    // Les 6 niveaux de la carte, dans l'ordre, plus inconnu.
    expect(g.encryption.map((e) => [e.key, e.n])).toEqual([
      ['wpa3', 1],
      ['wpa2-ent', 0],
      ['wpa2-psk', 2],
      ['wpa', 1],
      ['wep', 1],
      ['open', 1],
      ['unknown', 1],
    ])
    expect(g.robustness).toEqual([
      { level: 5, n: 1 },
      { level: 3, n: 2 },
      { level: 2, n: 1 },
      { level: 1, n: 1 },
      { level: 0, n: 1 },
      { level: null, n: 1 },
    ])
  })

  it('séries : jours continus, nouveaux par jour, cumul et parts de chiffrement', async () => {
    const t = await timeline(pool, TZ)
    expect(t.days).toHaveLength(5)
    expect(t.days.at(-1)).toBe((await generalStats(pool, TZ)).today)
    expect(t.daily).toEqual([1, 0, 4, 1, 1])
    expect(t.total).toEqual([1, 1, 5, 6, 7])
    expect(t.encryption.wep).toEqual([100, 100, 20, 16.67, 14.29])
    expect(t.encryption['wpa2-psk'].at(-1)).toBe(28.57)
    for (let i = 0; i < t.days.length; i++) {
      const sum = Object.values(t.encryption).reduce((s, v) => s + (v[i] ?? 0), 0)
      expect(sum).toBeCloseTo(100, 1)
    }
    // À la minute : mêmes totaux, minutes croissantes au format local, derniers états identiques.
    expect(t.minutes.every((m) => /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(m))).toBe(true)
    expect([...t.minutes].sort()).toEqual(t.minutes)
    expect(t.perMinute.reduce((a, b) => a + b, 0)).toBe(7)
    expect(t.minuteTotal.at(-1)).toBe(7)
    expect(t.minuteEncryption.wep.at(-1)).toBe(14.29)
    expect(t.minutes.at(-1)?.slice(0, 10)).toBe(t.days.at(-1))
  })

  it('SSID et constructeurs', async () => {
    const s = await ssidStats(pool)
    expect(s.ssids[0]).toEqual({ key: 'Livebox-1A2B', n: 2 })
    expect(s.ssids).toHaveLength(5)
    expect(s.hidden).toBe(1)
    expect(s.vendors).toEqual([{ key: 'Acme', n: 3 }])
    // BLE : le bit local ne s'applique pas, type d'adresse inconnu.
    expect(Object.fromEntries(s.macKinds.map((k) => [k.key, k.n]))).toEqual({
      universal: 6,
      local: 1,
      unknown: 1,
    })
  })

  it('classement : classes, réseaux masqués, opérateurs', async () => {
    const c = await classStats(pool)
    expect(Object.fromEntries(c.classes.map((k) => [k.key, k.n]))).toEqual({
      box: 3, // Livebox ×2, freebox
      router: 1, // TP-Link_1234 (SSID d'usine)
      unknown: 3,
    })
    expect(c.hidden).toBe(1)
    expect(c.hiddenWithParent).toBe(0)
    expect(c.hiddenClasses).toEqual([{ key: 'unknown', n: 1 }])
    expect(c.operators).toEqual([
      { key: 'orange', n: 2 },
      { key: 'free', n: 1 },
      { key: 'none', n: 4 },
    ])
    expect(c.operatorSources).toEqual([
      { key: 'orange', ssid: 2, sibling: 0, vendor: 0 },
      { key: 'free', ssid: 1, sibling: 0, vendor: 0 },
    ])
  })

  it('BLE : nombre, noms, signal, jours', async () => {
    const b = await bleStats(pool, TZ)
    expect(b).toMatchObject({ total: 1, named: 0, names: [], classes: [{ key: 'unknown', n: 1 }] })
    expect(b.rssi).toEqual([{ key: '-60', n: 1 }])
    expect(b.days).toHaveLength(1)
  })

  it('canaux, premiers octets et applications sources', async () => {
    const r = await radioStats(pool)
    expect(Object.fromEntries(r.channels.map((c) => [c.key, c.n]))).toEqual({
      '6': 3,
      '11': 1,
      '36': 2,
      '1005': 1,
    })
    expect(Object.fromEntries(r.octets.map((o) => [o.key, o.n]))).toEqual({
      '00': 2,
      '04': 1,
      '08': 1,
      '0C': 1,
      '10': 1,
      DA: 1,
    })
    expect(r.apps).toEqual([
      { key: 'GhostESP 1.4', files: 2, rows: 15 },
      { key: 'WiGLE 2.70', files: 1, rows: 7 },
    ])
  })

  it('géographique : pays, région, département, commune, hors zones', async () => {
    const g = await geoStats(pool)
    expect(g.countries).toEqual([{ code: 'FR', name: 'France', n: 8 }])
    expect(g.regions).toEqual([{ code: '84', name: 'Auvergne-Rhône-Alpes', n: 8 }])
    expect(g.departments).toEqual([{ code: '69', name: 'Rhône', n: 8 }])
    expect(g.communes).toEqual([{ code: '69123', name: 'Lyon', n: 8 }])
    expect(g.outside).toBe(1)
  })

  it('appareils : regroupés par matériel et firmware', async () => {
    const d = await deviceStats(pool)
    expect(d.devices).toHaveLength(2)
    expect(d.devices[0]).toMatchObject({
      ...GHOST,
      files: 2,
      rows: 15,
      newNetworks: 6,
    })
    expect(d.devices[1]).toMatchObject({ ...PIXEL, board: null, files: 1, rows: 7 })
  })

  it('traitement : historique et rejets par motif', async () => {
    const p = await processingStats(pool)
    expect(p.files).toHaveLength(5)
    expect(p.rejects).toEqual([
      { key: 'bad_rssi', n: 5 },
      { key: 'missing_coords', n: 1 },
    ])
  })

  it('API : session obligatoire, un point d’entrée par onglet', async () => {
    const t = await createTestApp()
    try {
      expect((await t.app.request('/api/stats/general')).status).toBe(401)
      const cookie = await t.login()
      for (const tab of [
        'general',
        'timeline',
        'ssids',
        'classes',
        'ble',
        'radio',
        'geo',
        'devices',
        'processing',
      ]) {
        const res = await t.app.request(`/api/stats/${tab}`, { headers: { Cookie: cookie } })
        expect(res.status, tab).toBe(200)
      }
      const g = (await (
        await t.app.request('/api/stats/general', { headers: { Cookie: cookie } })
      ).json()) as { wifi: number }
      expect(g.wifi).toBe(7)
    } finally {
      await t.close()
    }
  })
})
