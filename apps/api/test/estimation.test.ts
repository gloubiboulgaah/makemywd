import pg from 'pg'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { loadRootEnv } from './env.ts'
import { resetData } from './helpers.ts'

loadRootEnv()
const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL })
afterAll(() => pool.end())
beforeEach(async () => {
  await resetData(pool)
  await pool.query('TRUNCATE network_cluster, oui, admin_area')
})

const LAT0 = 45.75
const LON0 = 4.85
const M = 111_320
/** Point à `dist` mètres du centre, dans la direction `bearing` (degrés, 0 = nord). */
const at = (dist: number, bearing: number) => {
  const r = (bearing * Math.PI) / 180
  return {
    lat: LAT0 + (dist * Math.cos(r)) / M,
    lon: LON0 + (dist * Math.sin(r)) / (M * Math.cos((LAT0 * Math.PI) / 180)),
  }
}

type Obs = {
  lat: number
  lon: number
  rssi?: number
  day?: number
  minute?: number
  files?: number[]
  type?: string
}

async function observe(bssid: string, list: Obs[]) {
  for (const [i, o] of list.entries()) {
    const seen = new Date(Date.UTC(2026, 0, o.day ?? 1, 10, o.minute ?? i))
    await pool.query(
      `INSERT INTO observation (bssid, net_type, rssi, seen_at, lat, lon, file_ids)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [bssid, o.type ?? 'wifi', o.rssi ?? -70, seen, o.lat, o.lon, o.files ?? [1]],
    )
  }
}

async function recalc(...bssids: string[]) {
  const { rows } = await pool.query('SELECT * FROM recalc_networks($1)', [bssids])
  return rows[0] as { inserted: number; updated: number; deleted: number }
}

async function network(bssid: string) {
  const { rows } = await pool.query('SELECT * FROM network WHERE bssid = $1', [bssid])
  return rows[0]
}

const distM = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) =>
  Math.hypot((a.lat - b.lat) * M, (a.lon - b.lon) * M * Math.cos((LAT0 * Math.PI) / 180))

describe('network_qos', () => {
  it.each([
    [1, 1, 1, 0, 0],
    [2, 1, 1, 0, 1],
    [5, 1, 1, 0, 2],
    [5, 2, 1, 0, 3],
    [5, 3, 1, 0, 4],
    [5, 3, 2, 0, 5],
    [5, 3, 2, 0.24, 5],
    [5, 3, 2, 0.25, 6],
    [5, 3, 2, 0.5, 7],
    [500, 50, 30, 1, 7],
  ])('obs=%i sessions=%i jours=%i étalement=%f → %i', async (obs, sessions, days, cov, qos) => {
    const { rows } = await pool.query('SELECT network_qos($1, $2, $3, $4) AS q', [
      obs,
      sessions,
      days,
      cov,
    ])
    expect(rows[0].q).toBe(qos)
  })
})

describe('estimation de position', () => {
  it('une seule observation : position = l’observation, QoS 0', async () => {
    const p = at(0, 0)
    await observe('aa:00:00:00:00:01', [{ ...p }])
    expect(await recalc('aa:00:00:00:00:01')).toEqual({ inserted: 1, updated: 0, deleted: 0 })
    const n = await network('aa:00:00:00:00:01')
    expect(n.lat).toBeCloseTo(p.lat, 9)
    expect(n.lon).toBeCloseTo(p.lon, 9)
    expect(n).toMatchObject({ qos: 0, cluster_count: 1, moved: false, obs_count: 1 })
  })

  it('barycentre pondéré par (rssi + 100)², poids extrêmes compris', async () => {
    // -20 dBm → poids 80² = 6400 ; -120 dBm → plancher 1 ; -100 dBm → plancher 1.
    const a = at(0, 0)
    const b = at(100, 90)
    const c = at(100, 270)
    await observe('aa:00:00:00:02:02', [
      { ...a, rssi: -20 },
      { ...b, rssi: -120 },
      { ...c, rssi: -100 },
    ])
    await recalc('aa:00:00:00:02:02')
    const n = await network('aa:00:00:00:02:02')
    const expectedLon = (6400 * a.lon + b.lon + c.lon) / 6402
    // À quelques millimètres près : l'affinage par le signal (ADR-029) repasse par une projection locale.
    expect(n.lon).toBeCloseTo(expectedLon, 6)
    expect(distM(n, a)).toBeLessThan(0.1)
  })

  it('un signal fort tire la position vers lui', async () => {
    const strong = at(50, 0)
    const weak = at(50, 180)
    await observe('aa:00:00:00:00:03', [
      { ...strong, rssi: -40 },
      { ...weak, rssi: -90 },
    ])
    await recalc('aa:00:00:00:00:03')
    const n = await network('aa:00:00:00:00:03')
    // poids 60² = 3600 contre 10² = 100 → à ~2,7 m du point fort
    expect(distM(n, strong)).toBeLessThan(3)
  })

  it('vu d’un seul côté (arc ou ligne droite) : étalement faible, QoS plus bas que vu de tous côtés', async () => {
    const arc = [0, 10, 20, 30, 40, 50].map((b) => ({ ...at(60, b) }))
    const road = [-60, -30, -10, 10, 30, 60].map((d) => ({ ...at(Math.abs(d), d < 0 ? 270 : 90) }))
    const around = [0, 60, 120, 180, 240, 300].map((b) => ({ ...at(60, b) }))
    await observe('aa:00:00:00:00:04', arc)
    await observe('aa:00:00:00:00:14', road)
    await observe('aa:00:00:00:00:05', around)
    await recalc('aa:00:00:00:00:04', 'aa:00:00:00:00:14', 'aa:00:00:00:00:05')
    const one = await network('aa:00:00:00:00:04')
    const line = await network('aa:00:00:00:00:14')
    const all = await network('aa:00:00:00:00:05')
    expect(one.spread).toBeLessThan(0.25)
    expect(line.spread).toBeLessThan(0.01)
    expect(all.spread).toBeGreaterThan(0.9)
    expect(one.qos).toBe(2) // 6 obs → 2 ; 1 session, 1 jour, étalement faible → 0
    expect(line.qos).toBe(2)
    expect(all.qos).toBe(4) // + étalement ≥ 0,5 → 2
  })

  it('coin de rue (en L) : étalement intermédiaire', async () => {
    const corner = [
      ...[0, 20, 40, 60].map((d) => ({ ...at(d, 90) })),
      ...[20, 40].map((d) => ({ ...at(d, 0) })),
    ]
    await observe('aa:00:00:00:00:15', corner)
    await recalc('aa:00:00:00:00:15')
    const n = await network('aa:00:00:00:00:15')
    expect(n.spread).toBeGreaterThanOrEqual(0.25)
    expect(n.spread).toBeLessThan(0.9)
  })

  it('voiture stationnée (bruit GPS de quelques mètres) : pas d’étalement', async () => {
    const parked = [0, 45, 90, 135, 180, 225, 270, 315].map((b) => ({ ...at(2, b) }))
    await observe('aa:00:00:00:00:16', parked)
    await recalc('aa:00:00:00:00:16')
    expect(await network('aa:00:00:00:00:16')).toMatchObject({ spread: 0, qos: 2 })
  })

  it('sessions et jours distincts augmentent le QoS', async () => {
    const pts = [0, 60, 120, 180, 240, 300].map((b, i) => ({
      ...at(60, b),
      files: [1 + (i % 3)],
      day: 1 + (i % 2),
    }))
    await observe('aa:00:00:00:00:06', pts)
    await recalc('aa:00:00:00:00:06')
    expect(await network('aa:00:00:00:00:06')).toMatchObject({
      qos: 7,
      session_count: 3,
      day_count: 2,
    })
  })

  it('réseau déplacé : deux grappes séparées dans le temps, la plus lourde l’emporte', async () => {
    const before = [0, 1, 2].map((i) => ({ ...at(10 * i, 0), day: 1, rssi: -80 }))
    const after = [0, 1, 2, 3].map((i) => ({ ...at(5000 + 10 * i, 90), day: 20, rssi: -60 }))
    await observe('aa:00:00:00:00:07', [...before, ...after])
    await recalc('aa:00:00:00:00:07')
    const n = await network('aa:00:00:00:00:07')
    expect(n).toMatchObject({ cluster_count: 2, moved: true, best_obs_count: 4, obs_count: 7 })
    expect(distM(n, at(5015, 90))).toBeLessThan(30)
    const { rows } = await pool.query(
      'SELECT cluster_no, obs_count, is_best FROM network_cluster WHERE bssid = $1 ORDER BY cluster_no',
      ['aa:00:00:00:00:07'],
    )
    expect(rows).toEqual([
      { cluster_no: 1, obs_count: 3, is_best: false },
      { cluster_no: 2, obs_count: 4, is_best: true },
    ])
  })

  it('deux grappes simultanées ne sont pas un déplacement ; égalité de poids → la plus récente', async () => {
    await observe('aa:00:00:00:00:08', [
      { ...at(0, 0), day: 1, minute: 0 },
      { ...at(3000, 0), day: 1, minute: 30 },
      { ...at(0, 0), day: 1, minute: 60 },
      { ...at(3000, 0), day: 1, minute: 90 },
    ])
    await recalc('aa:00:00:00:00:08')
    const n = await network('aa:00:00:00:00:08')
    expect(n).toMatchObject({ cluster_count: 2, moved: false })
    expect(distM(n, at(3000, 0))).toBeLessThan(1) // même poids : celle vue en dernier
  })

  it('rayon selon le type : 2 km pour une cellule, 100 m pour le BLE', async () => {
    await observe('208_1_1_1', [
      { ...at(0, 0), type: 'lte' },
      { ...at(1500, 0), type: 'lte' },
    ])
    await observe('aa:00:00:00:00:09', [
      { ...at(0, 0), type: 'ble' },
      { ...at(150, 0), type: 'ble' },
    ])
    await recalc('208_1_1_1', 'aa:00:00:00:00:09')
    expect((await network('208_1_1_1')).cluster_count).toBe(1)
    expect((await network('aa:00:00:00:00:09')).cluster_count).toBe(2)
  })

  it('recalcul incrémental : seuls les réseaux demandés sont touchés', async () => {
    // Préfixes distincts : des radios sœurs (même appareil) seraient recalculées ensemble.
    await observe('aa:00:00:00:10:10', [{ ...at(0, 0) }])
    await observe('aa:00:00:00:11:11', [{ ...at(0, 0) }])
    await recalc('aa:00:00:00:10:10', 'aa:00:00:00:11:11')
    const before = (await network('aa:00:00:00:11:11')).updated_at
    await observe('aa:00:00:00:10:10', [{ ...at(20, 0), minute: 30 }])
    expect(await recalc('aa:00:00:00:10:10')).toEqual({ inserted: 0, updated: 1, deleted: 0 })
    expect((await network('aa:00:00:00:11:11')).updated_at).toEqual(before)
    expect((await network('aa:00:00:00:10:10')).obs_count).toBe(2)
  })

  it('supprime le réseau quand il n’a plus d’observation', async () => {
    await observe('aa:00:00:00:00:12', [{ ...at(0, 0) }])
    await recalc('aa:00:00:00:00:12')
    await pool.query(`DELETE FROM observation WHERE bssid = 'aa:00:00:00:00:12'`)
    expect(await recalc('aa:00:00:00:00:12')).toEqual({ inserted: 0, updated: 0, deleted: 1 })
    const { rowCount } = await pool.query(
      `SELECT 1 FROM network_cluster WHERE bssid = 'aa:00:00:00:00:12'`,
    )
    expect(rowCount).toBe(0)
  })
})

describe('constructeur, type d’adresse et limites administratives', () => {
  it('OUI : préfixe le plus long, adresse locale ou universelle', async () => {
    await pool.query(`INSERT INTO oui (prefix, registry, vendor) VALUES
      ('0025DF', 'MA-L', 'Large Corp'), ('0025DFA', 'MA-M', 'Medium Corp'), ('70B3D5123', 'MA-S', 'Small Corp')`)
    await observe('00:25:df:a1:00:01', [{ ...at(0, 0) }])
    await observe('00:25:df:11:00:01', [{ ...at(0, 0) }])
    await observe('70:b3:d5:12:34:56', [{ ...at(0, 0) }])
    await observe('da:a1:19:00:00:01', [{ ...at(0, 0) }])
    await observe('208_1_9_9', [{ ...at(0, 0), type: 'lte' }])
    await recalc(
      '00:25:df:a1:00:01',
      '00:25:df:11:00:01',
      '70:b3:d5:12:34:56',
      'da:a1:19:00:00:01',
      '208_1_9_9',
    )
    expect(await network('00:25:df:a1:00:01')).toMatchObject({
      oui_vendor: 'Medium Corp',
      mac_kind: 'universal',
    })
    expect(await network('00:25:df:11:00:01')).toMatchObject({ oui_vendor: 'Large Corp' })
    expect(await network('70:b3:d5:12:34:56')).toMatchObject({ oui_vendor: 'Small Corp' })
    expect(await network('da:a1:19:00:00:01')).toMatchObject({
      oui_vendor: null,
      mac_kind: 'local',
    })
    expect(await network('208_1_9_9')).toMatchObject({ oui_vendor: null, mac_kind: null })
  })

  it('codes administratifs du point estimé', async () => {
    const square = (half: number) =>
      `ST_Multi(ST_Transform(ST_MakeEnvelope(${LON0 - half}, ${LAT0 - half}, ${LON0 + half}, ${LAT0 + half}, 4326), 3857))`
    await pool.query(`INSERT INTO admin_area (level, code, name, geom) VALUES
      ('country', 'FR', 'France', ${square(1)}),
      ('region', '84', 'Auvergne-Rhône-Alpes', ${square(0.5)}),
      ('department', '69', 'Rhône', ${square(0.2)}),
      ('commune', '69123', 'Lyon', ${square(0.05)})`)
    await observe('aa:00:00:00:00:13', [{ ...at(0, 0) }])
    await recalc('aa:00:00:00:00:13')
    expect(await network('aa:00:00:00:00:13')).toMatchObject({
      country_code: 'FR',
      region_code: '84',
      department_code: '69',
      commune_code: '69123',
    })
    await pool.query(`UPDATE admin_area SET code = 'XX' WHERE level = 'commune'`)
    await pool.query('SELECT refresh_network_lookups()')
    expect((await network('aa:00:00:00:00:13')).commune_code).toBe('XX')
  })
})
