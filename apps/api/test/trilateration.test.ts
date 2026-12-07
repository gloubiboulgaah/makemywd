import pg from 'pg'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { loadRootEnv } from './env.ts'
import { resetData } from './helpers.ts'

loadRootEnv()
const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL })
afterAll(() => pool.end())
beforeEach(async () => {
  await resetData(pool)
  await pool.query('TRUNCATE network_cluster, building, building_tile')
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

/** Signal d'un point d'accès en `ap`, mesuré en `p` : `p0` dBm à 1 m (−35 par défaut), exposant 3. */
const rssiAt = (ap: P, p: P, p0 = -35) =>
  p0 - 30 * Math.log10(Math.max(1, Math.hypot(ap.x - p.x, ap.y - p.y)))

/**
 * Point de mesure : position GPS enregistrée, précision GPS déclarée (`acc`), et position réelle
 * de la mesure si le GPS a dérivé (`at`).
 */
type Pt = P & { acc?: number; at?: P; file?: number }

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
  /** Puissance à 1 m (dBm). */
  p0?: number
}

async function seed(bssid: string, ap: P, path: Pt[], opts: SeedOpts = {}) {
  const { type = 'wifi', jitter = 0, noise = 0, seed = 1, p0 = -35 } = opts
  const next = rng(seed)
  const obs = path.map((p) => {
    const x = p.x + (jitter ? jitter * randn(next) : 0)
    const y = p.y + (jitter ? jitter * randn(next) : 0)
    const rssi = Math.round(rssiAt(ap, p.at ?? p, p0) + (noise ? noise * randn(next) : 0))
    return { ...p, x, y, rssi }
  })
  for (const [i, o] of obs.entries()) {
    await pool.query(
      `INSERT INTO observation (bssid, net_type, rssi, seen_at, lat, lon, accuracy, file_ids)
       VALUES ($1, $2, $3, $4, $5, $6, $7, ARRAY[$8::integer])`,
      [
        bssid,
        type,
        o.rssi,
        new Date(Date.UTC(2026, 0, 1, 10, i)),
        ll(o.x, o.y).lat,
        ll(o.x, o.y).lon,
        o.acc ?? null,
        o.file ?? 1,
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

  it('Wi-Fi vu une seule fois, sans bâtiment : reste au point GPS, dispersion = distance probable', async () => {
    const { est, obs, geo_sigma } = await seed('aa:00:00:00:00:04', { x: 30, y: 0 }, [
      { x: 0, y: 0 },
    ])
    expect(err(est, obs[0] as P)).toBeLessThan(0.5)
    // −35 − 30·log10(30) ≈ −79 dBm : avec P0 ≈ −42, distance probable ~ 20–30 m.
    expect(geo_sigma).toBeGreaterThan(10)
    expect(geo_sigma).toBeLessThan(60)
  })

  it('BLE avec moins de 4 observations : barycentre inchangé, pas de dispersion', async () => {
    const { est, centroid, geo_sigma } = await seed(
      'aa:00:00:00:00:09',
      AP,
      [L[8] as P, L[10] as P, L[12] as P],
      { type: 'ble' },
    )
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

/** Bâtiment carré de `size` mètres centré en `c` (coordonnées locales). */
async function building(c: P, size = 14) {
  const a = ll(c.x - size / 2, c.y - size / 2)
  const b = ll(c.x + size / 2, c.y + size / 2)
  await pool.query(
    `INSERT INTO building (z, x, y, geom)
     VALUES (14, 0, 0, ST_Transform(ST_MakeEnvelope($1, $2, $3, $4, 4326), 3857))`,
    [a.lon, a.lat, b.lon, b.lat],
  )
}

describe('a priori bâtiments', () => {
  // Rue nord-sud en x = 0, maisons tous les 30 m d'un seul côté.
  const street = line({ x: 0, y: -100 }, { x: 0, y: 100 }, 21)
  const row = async (side: 1 | -1) => {
    for (let y = -120; y <= 120; y += 30) await building({ x: side * 25, y })
  }

  it('rue droite bâtie d’un seul côté : le point d’accès passe du bon côté', async () => {
    await row(1)
    const ap = { x: 25, y: 0 }
    const { est, centroid, obs } = await seed('bb:00:00:00:00:01', ap, street, {
      jitter: 3,
      noise: 6,
      seed: 5,
    })
    expect(lateral(est, obs) * Math.sign(lateral(ap, obs))).toBeGreaterThan(10)
    expect(err(est, ap)).toBeLessThan(15)
    expect(err(est, ap)).toBeLessThan(err(centroid, ap))
  })

  it('même rue, côté ouest bâti : symétrique', async () => {
    await row(-1)
    const ap = { x: -25, y: 0 }
    const { est } = await seed('bb:00:00:00:00:02', ap, street, { jitter: 3, noise: 6, seed: 5 })
    expect(est.x).toBeLessThan(-10)
    expect(err(est, ap)).toBeLessThan(15)
  })

  it('une seule observation : placé dans le bâtiment le plus plausible', async () => {
    // Un seul bâtiment à ~25 m du point de mesure : c'est là que le signal le place.
    await building({ x: 20, y: 15 }, 12)
    const ap = { x: 20, y: 15 }
    const { est, obs } = await seed('bb:00:00:00:00:03', ap, [{ x: 0, y: 0 }])
    expect(err(est, ap)).toBeLessThan(10)
    expect(err(est, obs[0] as P)).toBeGreaterThan(15)
  })

  it('bâtiments hors de portée : comportement sans bâtiment', async () => {
    await building({ x: 400, y: 0 })
    const path = line({ x: 0, y: -100 }, { x: 0, y: 100 }, 21)
    const { est, centroid } = await seed('bb:00:00:00:00:04', { x: 50, y: 0 }, path)
    expect(err(est, centroid)).toBeLessThan(0.5)
  })
})

describe('radios d’un même appareil et précision GPS', () => {
  it('2,4 et 5 GHz d’une même box : position commune, ambiguïtés croisées', async () => {
    // Chaque radio n'est vue que depuis une rue droite (côté indéterminé seule) ; les deux rues
    // se croisent : ensemble, elles désignent un seul point.
    const ap = { x: 40, y: 30 }
    await seed('dd:00:00:00:35:48', ap, line({ x: 0, y: -100 }, { x: 0, y: 100 }, 21))
    const b = await seed('dd:00:00:00:35:4c', ap, line({ x: -100, y: 0 }, { x: 100, y: 0 }, 21), {
      p0: -45,
    })
    const { rows } = await pool.query(
      `SELECT bssid, lat, lon FROM network WHERE bssid LIKE 'dd:00:00:00:35:4%' ORDER BY bssid`,
    )
    expect(rows).toHaveLength(2)
    expect(err(toM(rows[0]), toM(rows[1]))).toBeLessThan(0.01)
    expect(err(b.est, ap)).toBeLessThan(15)
  })

  it('préfixes différents : appareils distincts, pas de position commune', async () => {
    const path = line({ x: 0, y: -100 }, { x: 0, y: 100 }, 21)
    const a = await seed('dd:00:00:00:35:48', { x: 30, y: 40 }, path)
    const b = await seed('dd:00:00:00:35:58', { x: -30, y: -40 }, path)
    expect(err(a.est, b.est)).toBeGreaterThan(20)
  })

  it('radios sœurs trop éloignées (> colocate_m) : non fusionnées', async () => {
    const a = await seed(
      'dd:00:00:00:36:41',
      { x: 30, y: 0 },
      line({ x: 0, y: -50 }, { x: 0, y: 50 }, 11),
    )
    const b = await seed(
      'dd:00:00:00:36:42',
      { x: 430, y: 0 },
      line({ x: 400, y: -50 }, { x: 400, y: 50 }, 11),
    )
    expect(err(a.est, b.est)).toBeGreaterThan(300)
  })

  it('fichier enregistré immobile : ses mesures sont replacées à sa position fixe', async () => {
    const ap = { x: -50, y: 45 }
    const home = { x: -48, y: 42 }
    // Trajet à pied (GPS correct), puis session à domicile : mesures prises à 3 m de l'AP mais
    // enregistrées par un GPS qui a dérivé de 100 m (précision annoncée 15 m).
    const walk: Pt[] = [
      ...line({ x: -100, y: -100 }, { x: -100, y: 0 }, 11),
      ...line({ x: -90, y: 0 }, { x: 0, y: 0 }, 10),
    ].map((p) => ({ ...p, acc: 5 }))
    const session: Pt[] = Array.from({ length: 8 }, (_, i) => ({
      x: -10 + i,
      y: -50,
      acc: 15,
      at: home,
      file: 2,
    }))
    await pool.query(
      `INSERT INTO source_file (id, filename, sha256, bytes, status, stored_path)
       VALUES (2, 'maison.csv', 'trilat-2', 1, 'done', '/nonexistent')`,
    )
    try {
      const drifted = await seed('ee:00:00:00:00:01', ap, [...walk, ...session])
      expect(err(drifted.est, ap)).toBeGreaterThan(40)
      const { lat, lon } = ll(home.x, home.y)
      await pool.query('UPDATE source_file SET fixed_lat = $1, fixed_lon = $2 WHERE id = 2', [
        lat,
        lon,
      ])
      const fixed = await seed('ee:00:00:00:01:01', ap, [...walk, ...session])
      expect(err(fixed.est, ap)).toBeLessThan(12)
    } finally {
      await pool.query('DELETE FROM source_file WHERE id = 2')
    }
  })
})
