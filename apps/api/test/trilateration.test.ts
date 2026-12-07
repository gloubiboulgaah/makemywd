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

/** Générateur déterministe : les tests ne dépendent pas d'un tirage aléatoire. */
function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}
function randn(next: () => number) {
  return Math.sqrt(-2 * Math.log(Math.max(1e-9, next()))) * Math.cos(2 * Math.PI * next())
}

/** Signal d'un point d'accès en `ap`, mesuré en `p` : −35 dBm à 1 m, exposant 3. */
const rssiAt = (ap: P, p: P) =>
  -35 - 30 * Math.log10(Math.max(1, Math.hypot(ap.x - p.x, ap.y - p.y)))

const line = (from: P, to: P, n: number): P[] =>
  Array.from({ length: n }, (_, i) => ({
    x: from.x + ((to.x - from.x) * i) / (n - 1),
    y: from.y + ((to.y - from.y) * i) / (n - 1),
  }))

type SeedOpts = {
  type?: string
  /** Écart-type du bruit GPS, en mètres. */
  jitter?: number
  /** Écart-type du bruit de signal, en dB. */
  noise?: number
  seed?: number
}

async function seed(bssid: string, ap: P, path: P[], opts: SeedOpts = {}) {
  const { type = 'wifi', jitter = 0, noise = 0, seed = 1 } = opts
  const next = rng(seed)
  const obs = path.map((p) => {
    const x = p.x + (jitter ? jitter * randn(next) : 0)
    const y = p.y + (jitter ? jitter * randn(next) : 0)
    const rssi = Math.round(rssiAt(ap, p) + (noise ? noise * randn(next) : 0))
    return { ...p, x, y, rssi }
  })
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
  const { rows } = await pool.query('SELECT lat, lon, geo_sigma FROM network WHERE bssid = $1', [
    bssid,
  ])
  return { est: toM(rows[0]), centroid, obs, geo_sigma: rows[0]?.geo_sigma as number | null }
}

const err = (a: P, b: P) => Math.hypot(a.x - b.x, a.y - b.y)

/** Écart latéral d'un point à l'axe principal des observations (0 = sur la trace). */
function lateral(p: P, obs: { x: number; y: number }[]) {
  const n = obs.length
  const mx = obs.reduce((s, o) => s + o.x, 0) / n
  const my = obs.reduce((s, o) => s + o.y, 0) / n
  let vx = 0
  let vy = 0
  let cxy = 0
  for (const o of obs) {
    vx += (o.x - mx) ** 2
    vy += (o.y - my) ** 2
    cxy += (o.x - mx) * (o.y - my)
  }
  const theta = 0.5 * Math.atan2(2 * cxy, vx - vy)
  return -(p.x - mx) * Math.sin(theta) + (p.y - my) * Math.cos(theta)
}

describe('affinage de position par la force du signal', () => {
  // Trace en L ; le point d'accès est à l'écart, côté intérieur de l'angle.
  const L = [
    ...line({ x: -100, y: -100 }, { x: -100, y: 0 }, 11),
    ...line({ x: -90, y: 0 }, { x: 0, y: 0 }, 10),
  ]
  const AP = { x: -50, y: 45 }

  it('trace en L : sort de la trace et se rapproche du vrai point', async () => {
    const { est, centroid, geo_sigma } = await seed('aa:00:00:00:00:01', AP, L)
    expect(err(est, AP)).toBeLessThan(err(centroid, AP) * 0.6)
    expect(err(est, AP)).toBeLessThan(30)
    expect(geo_sigma).not.toBeNull()
  })

  it('trace rectiligne bruitée : ne s’invente pas un côté', async () => {
    const ap = { x: 0, y: 50 }
    const path = line({ x: 0, y: -100 }, { x: 0, y: 100 }, 21)
    const { est, centroid, obs } = await seed('aa:00:00:00:00:02', ap, path, {
      jitter: 3,
      noise: 6,
      seed: 7,
    })
    // Le vrai point est à 50 m de la trace ; l'estimation reste collée à la trace
    // (la moyenne a posteriori est symétrique des deux côtés).
    expect(Math.abs(lateral(est, obs))).toBeLessThan(15)
    expect(err(est, ap)).toBeLessThan(err(centroid, ap) + 10)
  })

  it('trace en ligne droite sans bruit : côté indéterminé, position inchangée', async () => {
    const ap = { x: 50, y: 0 }
    const { est, centroid } = await seed(
      'aa:00:00:00:00:03',
      ap,
      line({ x: 0, y: -100 }, { x: 0, y: 100 }, 21),
    )
    expect(err(est, centroid)).toBeLessThan(0.5)
  })

  it('moins de 4 observations : barycentre inchangé, pas de dispersion', async () => {
    const { est, centroid, geo_sigma } = await seed('aa:00:00:00:00:04', AP, [
      L[0] as P,
      L[10] as P,
      L[20] as P,
    ])
    expect(err(est, centroid)).toBeLessThan(0.5)
    expect(geo_sigma).toBeNull()
  })

  it('cellules : jamais affinées', async () => {
    const { est, centroid, geo_sigma } = await seed('208_1_1_1', AP, L, { type: 'lte' })
    expect(err(est, centroid)).toBeLessThan(0.5)
    expect(geo_sigma).toBeNull()
  })

  it('la meilleure grappe suit la position affinée', async () => {
    const { est } = await seed('aa:00:00:00:00:05', AP, L)
    const { rows } = await pool.query(
      'SELECT lat, lon FROM network_cluster WHERE bssid = $1 AND is_best',
      ['aa:00:00:00:00:05'],
    )
    expect(err(toM(rows[0]), est)).toBeLessThan(0.01)
  })

  it('plus d’observations sur un carrefour : dispersion a posteriori plus faible', async () => {
    const ap = { x: -50, y: 45 }
    const sparse = await seed(
      'aa:00:00:00:00:06',
      ap,
      [
        ...line({ x: -100, y: -100 }, { x: -100, y: 0 }, 6),
        ...line({ x: -95, y: 0 }, { x: 0, y: 0 }, 6),
      ],
      { noise: 6, seed: 3 },
    )
    const dense = await seed(
      'aa:00:00:00:00:07',
      ap,
      [
        ...line({ x: -100, y: -100 }, { x: -100, y: 0 }, 25),
        ...line({ x: -95, y: 0 }, { x: 0, y: 0 }, 25),
      ],
      { noise: 6, seed: 3 },
    )
    expect(sparse.geo_sigma).not.toBeNull()
    expect(dense.geo_sigma).not.toBeNull()
    expect(dense.geo_sigma as number).toBeLessThan(sparse.geo_sigma as number)
  })

  it('recalcul idempotent', async () => {
    await seed('aa:00:00:00:00:08', AP, L, { jitter: 2, noise: 4, seed: 11 })
    const before = await pool.query('SELECT lat, lon, geo_sigma FROM network WHERE bssid = $1', [
      'aa:00:00:00:00:08',
    ])
    await pool.query('SELECT recalc_networks($1)', [['aa:00:00:00:00:08']])
    const after = await pool.query('SELECT lat, lon, geo_sigma FROM network WHERE bssid = $1', [
      'aa:00:00:00:00:08',
    ])
    expect(after.rows[0].lat).toBeCloseTo(before.rows[0].lat, 9)
    expect(after.rows[0].lon).toBeCloseTo(before.rows[0].lon, 9)
    expect(after.rows[0].geo_sigma).toBeCloseTo(before.rows[0].geo_sigma, 5)
  })
})
