import pg from 'pg'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { loadRootEnv } from './env.ts'
import { resetData } from './helpers.ts'

loadRootEnv()
const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL })
afterAll(() => pool.end())
beforeEach(async () => {
  await resetData(pool)
  await pool.query('TRUNCATE network_cluster')
})

const LAT0 = 45.75
const LON0 = 4.85
const KY = 110_574
const KX = 111_320 * Math.cos((LAT0 * Math.PI) / 180)
/** Mètres (est, nord) autour du centre de test → coordonnées. */
const ll = (x: number, y: number) => ({ lat: LAT0 + y / KY, lon: LON0 + x / KX })
const toM = (p: { lat: number; lon: number }) => ({
  x: (p.lon - LON0) * KX,
  y: (p.lat - LAT0) * KY,
})

type P = { x: number; y: number }
/** Signal d'un point d'accès en `ap`, mesuré en `p` : −35 dBm à 1 m, exposant 3, bruit déterministe ±2 dB. */
const rssiAt = (ap: P, p: P, i: number) =>
  Math.round(
    -35 - 30 * Math.log10(Math.max(1, Math.hypot(ap.x - p.x, ap.y - p.y))) + 2 * Math.sin(i * 2.3),
  )

const line = (from: P, to: P, n: number): P[] =>
  Array.from({ length: n }, (_, i) => ({
    x: from.x + ((to.x - from.x) * i) / (n - 1),
    y: from.y + ((to.y - from.y) * i) / (n - 1),
  }))

async function seed(bssid: string, ap: P, path: P[], type = 'wifi') {
  const obs = path.map((p, i) => ({ ...p, rssi: rssiAt(ap, p, i) }))
  for (const [i, o] of obs.entries()) {
    await pool.query(
      `INSERT INTO observation (bssid, net_type, rssi, seen_at, lat, lon, file_ids)
       VALUES ($1, $2, $3, $4, $5, $6, '{1}')`,
      [
        bssid,
        type,
        o.rssi,
        new Date(Date.UTC(2026, 0, 1, 10, i)),
        ll(o.x, o.y).lat,
        ll(o.x, o.y).lon,
      ],
    )
  }
  await pool.query('SELECT recalc_networks($1)', [[bssid]])
  // Barycentre pondéré de référence (ancienne estimation), en mètres.
  const w = (r: number) => Math.max(1, r + 100) ** 2
  const sw = obs.reduce((s, o) => s + w(o.rssi), 0)
  const centroid = {
    x: obs.reduce((s, o) => s + w(o.rssi) * o.x, 0) / sw,
    y: obs.reduce((s, o) => s + w(o.rssi) * o.y, 0) / sw,
  }
  const { rows } = await pool.query('SELECT lat, lon FROM network WHERE bssid = $1', [bssid])
  return { est: toM(rows[0]), centroid }
}

const err = (a: P, b: P) => Math.hypot(a.x - b.x, a.y - b.y)

describe('affinage de position par la force du signal', () => {
  // Trace en L ; le point d'accès est à l'écart, côté intérieur de l'angle.
  const L = [
    ...line({ x: -100, y: -100 }, { x: -100, y: 0 }, 11),
    ...line({ x: -90, y: 0 }, { x: 0, y: 0 }, 10),
  ]
  const AP = { x: -50, y: 45 }

  it('sort de la trace : plus proche du vrai point que le barycentre', async () => {
    const { est, centroid } = await seed('aa:00:00:00:00:01', AP, L)
    expect(err(est, AP)).toBeLessThan(err(centroid, AP) * 0.6)
    expect(err(est, AP)).toBeLessThan(30)
  })

  it('trace en ligne droite : côté inconnu, la position reste le barycentre', async () => {
    const ap = { x: 50, y: 0 }
    const { est, centroid } = await seed(
      'aa:00:00:00:00:02',
      ap,
      line({ x: 0, y: -100 }, { x: 0, y: 100 }, 21),
    )
    expect(err(est, centroid)).toBeLessThan(0.5)
  })

  it('moins de 4 observations : barycentre inchangé', async () => {
    const { est, centroid } = await seed('aa:00:00:00:00:03', AP, [
      L[0] as P,
      L[10] as P,
      L[20] as P,
    ])
    expect(err(est, centroid)).toBeLessThan(0.5)
  })

  it('cellules : jamais affinées', async () => {
    const { est, centroid } = await seed('208_1_1_1', AP, L, 'lte')
    expect(err(est, centroid)).toBeLessThan(0.5)
  })

  it('la meilleure grappe suit la position affinée', async () => {
    const { est } = await seed('aa:00:00:00:00:04', AP, L)
    const { rows } = await pool.query(
      'SELECT lat, lon FROM network_cluster WHERE bssid = $1 AND is_best',
      ['aa:00:00:00:00:04'],
    )
    expect(err(toM(rows[0]), est)).toBeLessThan(0.01)
  })
})
