import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { loadRootEnv } from './env.ts'
import { resetData } from './helpers.ts'

// Classement des réseaux (ADR-038), SSID masqués (ADR-040) et imports masquables (ADR-040).
loadRootEnv()
const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL })
afterAll(() => pool.end())
beforeEach(() => resetData(pool))

// Constructeurs fictifs de la base OUI de test (préfixes réservés aux tests).
const OUI: [string, string][] = [
  ['0C1B2C', 'FREEBOX SAS'],
  ['0C1B2D', 'Sagemcom Broadband SAS'],
  ['0C1B2E', 'Hangzhou Hikvision Digital Technology'],
  ['0C1B2F', 'Cisco Systems, Inc'],
]
beforeAll(async () => {
  for (const [prefix, vendor] of OUI)
    await pool.query(
      `INSERT INTO oui (prefix, registry, vendor) VALUES ($1, 'TEST', $2)
       ON CONFLICT (prefix) DO UPDATE SET vendor = EXCLUDED.vendor`,
      [prefix, vendor],
    )
})
afterAll(() =>
  pool
    .query('DELETE FROM oui WHERE prefix = ANY ($1)', [OUI.map(([p]) => p)])
    .then(() => undefined),
)

type Net = { bssid: string; ssid?: string | null; auth?: string; type?: string; file?: number }

async function add(list: Net[]) {
  for (const n of list)
    await pool.query(
      `INSERT INTO observation (bssid, net_type, ssid, auth_mode, security_level, rssi, seen_at, lat, lon, file_ids)
       VALUES ($1, $2, $3, $4, 3, -60, '2026-03-01T12:00:00Z'::timestamptz + $5 * interval '1 day',
               45.75, 4.85, ARRAY[$5::integer])`,
      [n.bssid, n.type ?? 'wifi', n.ssid ?? null, n.auth ?? '[WPA2-PSK-CCMP][ESS]', n.file ?? 1],
    )
  await pool.query('SELECT recalc_networks($1)', [[...new Set(list.map((n) => n.bssid))]])
}

async function net(bssid: string) {
  const { rows } = await pool.query(
    `SELECT ssid, device_class AS cls, operator AS op, operator_src AS "opSrc", vendor_guess AS guess,
            vendor_guess_src AS "guessSrc", parent_bssid AS parent, mac_kind AS "macKind", map_hidden AS hidden
     FROM network WHERE bssid = $1`,
    [bssid],
  )
  return rows[0]
}

describe('classify_networks', () => {
  it('réseau masqué d’une box : parent, constructeur déduit, opérateur du voisin', async () => {
    await add([
      { bssid: '0c:1b:2d:11:22:30', ssid: 'Livebox-A1B2' },
      // Adresse locale (0e), mêmes octets 2 à 5, dernier octet proche : même appareil.
      { bssid: '0e:1b:2d:11:22:31', ssid: null },
    ])
    expect(await net('0c:1b:2d:11:22:30')).toMatchObject({
      cls: 'box',
      op: 'orange',
      opSrc: 'ssid',
    })
    expect(await net('0e:1b:2d:11:22:31')).toMatchObject({
      cls: 'box_service',
      parent: '0c:1b:2d:11:22:30',
      guess: 'Sagemcom Broadband SAS',
      guessSrc: 'sibling',
      op: 'orange',
      opSrc: 'sibling',
    })
  })

  it('le parent arrive après le réseau masqué : le masqué est reclassé', async () => {
    await add([{ bssid: '0e:1b:2d:44:55:01', ssid: null }])
    // Seul : constructeur par le bit local effacé (0e → 0c), Sagemcom n'identifie pas l'opérateur.
    expect(await net('0e:1b:2d:44:55:01')).toMatchObject({
      cls: 'box_service',
      parent: null,
      guess: 'Sagemcom Broadband SAS',
      guessSrc: 'cleared',
      op: null,
    })
    await add([{ bssid: '0c:1b:2d:44:55:00', ssid: 'Bbox-12345678' }])
    expect(await net('0e:1b:2d:44:55:01')).toMatchObject({
      parent: '0c:1b:2d:44:55:00',
      guessSrc: 'sibling',
      op: 'bouygues',
      opSrc: 'sibling',
    })
  })

  it('SSID renommé : opérateur et classe par le constructeur déduit', async () => {
    await add([{ bssid: '0e:1b:2c:00:00:01', ssid: 'Chez nous' }])
    expect(await net('0e:1b:2c:00:00:01')).toMatchObject({
      cls: 'box',
      op: 'free',
      opSrc: 'vendor',
      guess: 'FREEBOX SAS',
      guessSrc: 'cleared',
    })
  })

  it('nature par le nom, le constructeur et le 802.1X', async () => {
    await add([
      { bssid: '0c:1b:2e:00:00:01', ssid: 'Maison' },
      { bssid: '02:00:00:02:00:00', ssid: 'My VW 1234' },
      { bssid: '02:00:00:03:00:00', ssid: 'DIRECT-7A-HP OfficeJet 8010' },
      { bssid: '02:00:00:04:00:00', ssid: 'iPhone de Camille' },
      { bssid: '02:00:00:05:00:00', ssid: 'Corp', auth: '[WPA2-EAP-CCMP][ESS]' },
      { bssid: '0c:1b:2f:00:00:06', ssid: 'Bureau' },
      { bssid: '02:00:00:07:00:00', ssid: 'TP-Link_A1B2_EXT' },
      { bssid: '02:00:00:08:00:00', ssid: 'ESP_4F2A1C' },
      { bssid: '02:00:00:09:00:00', ssid: 'FreeWifi_secure', auth: '[WPA2-EAP-CCMP][ESS]' },
      { bssid: '02:00:00:0a:00:00', ssid: 'Les Pins - Invités' },
      { bssid: '02:00:00:0b:00:00', ssid: 'TP-Link_A1B2' },
      { bssid: '02:00:00:0c:00:00', ssid: 'Tralala' },
      { bssid: 'c0:00:00:00:00:0d', ssid: 'JBL Flip 5', type: 'ble' },
      { bssid: 'c0:00:00:00:00:0e', ssid: null, type: 'ble' },
    ])
    const cls = async (b: string) => (await net(b))?.cls
    expect(await cls('0c:1b:2e:00:00:01')).toBe('camera')
    expect(await cls('02:00:00:02:00:00')).toBe('vehicle')
    expect(await cls('02:00:00:03:00:00')).toBe('printer')
    expect(await cls('02:00:00:04:00:00')).toBe('phone')
    expect(await cls('02:00:00:05:00:00')).toBe('enterprise')
    expect(await cls('0c:1b:2f:00:00:06')).toBe('enterprise')
    expect(await cls('02:00:00:07:00:00')).toBe('repeater')
    expect(await cls('02:00:00:08:00:00')).toBe('iot')
    expect(await cls('02:00:00:09:00:00')).toBe('hotspot')
    expect(await cls('02:00:00:0a:00:00')).toBe('guest')
    expect(await cls('02:00:00:0b:00:00')).toBe('router')
    expect(await cls('02:00:00:0c:00:00')).toBe('unknown')
    expect(await cls('c0:00:00:00:00:0d')).toBe('media')
    expect(await net('c0:00:00:00:00:0e')).toMatchObject({ cls: 'unknown', macKind: null })
    expect((await net('02:00:00:09:00:00'))?.op).toBe('free')
  })
})

describe('SSID masqués', () => {
  it('« <hidden> » en base devient NULL ; le dernier vrai nom l’emporte', async () => {
    await pool.query(
      `INSERT INTO observation (bssid, net_type, ssid, rssi, seen_at, lat, lon, file_ids) VALUES
       ('02:00:00:00:01:01', 'wifi', 'Salon', -60, '2026-03-01T10:00:00Z', 45.75, 4.85, '{1}'),
       ('02:00:00:00:01:01', 'wifi', NULL, -60, '2026-03-01T11:00:00Z', 45.75, 4.85, '{1}')`,
    )
    await pool.query(`SELECT recalc_networks('{02:00:00:00:01:01}')`)
    expect((await net('02:00:00:00:01:01'))?.ssid).toBe('Salon')
    const { rows } = await pool.query(
      `SELECT is_hidden_ssid_marker('<hidden>') AS a, is_hidden_ssid_marker(' ') AS b,
              is_hidden_ssid_marker('hidden') AS c`,
    )
    expect(rows[0]).toEqual({ a: true, b: true, c: false })
  })
})

describe('set_file_visibility', () => {
  it('masque les réseaux vus seulement dans un fichier masqué', async () => {
    await pool.query(
      `INSERT INTO source_file (id, filename, sha256, bytes, status, stored_path) VALUES
       (1, 'a.csv', 'a', 1, 'done', '/x'), (2, 'b.csv', 'b', 1, 'done', '/x')`,
    )
    await add([
      { bssid: '02:00:00:00:02:01', ssid: 'Seul A', file: 1 },
      { bssid: '02:00:00:00:02:02', ssid: 'Seul B', file: 2 },
    ])
    // Vu dans les deux fichiers.
    await pool.query(
      `INSERT INTO observation (bssid, net_type, ssid, rssi, seen_at, lat, lon, file_ids)
       VALUES ('02:00:00:00:02:03', 'wifi', 'Les deux', -60, '2026-03-01T12:00:00Z', 45.75, 4.85, '{1,2}')`,
    )
    await pool.query(`SELECT recalc_networks('{02:00:00:00:02:03}')`)
    const grid = async () =>
      (
        await pool.query<{ n: number }>(
          'SELECT coalesce(sum(n), 0)::int AS n FROM grid_cell WHERE z = 13',
        )
      ).rows[0]?.n
    expect(await grid()).toBe(3)

    expect((await pool.query('SELECT set_file_visibility(1, false) AS k')).rows[0].k).toBe(1)
    expect((await net('02:00:00:00:02:01'))?.hidden).toBe(true)
    expect((await net('02:00:00:00:02:03'))?.hidden).toBe(false)
    expect(await grid()).toBe(2)
    const visible = await pool.query(
      `SELECT count(*)::int AS n FROM network n, parse_map_filter('{}') f WHERE map_filter_match(f, n)`,
    )
    expect(visible.rows[0].n).toBe(2)

    // Un nouvel import qui revoit le réseau le rend visible.
    await add([{ bssid: '02:00:00:00:02:01', ssid: 'Seul A', file: 2 }])
    expect((await net('02:00:00:00:02:01'))?.hidden).toBe(false)

    await pool.query('SELECT set_file_visibility(1, true)')
    expect(await grid()).toBe(3)
  })
})
