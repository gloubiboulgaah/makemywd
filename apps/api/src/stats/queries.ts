import {
  type BleStats,
  type ClassStats,
  type Counted,
  type DeviceClass,
  type DeviceStats,
  ENCRYPTIONS,
  type Encryption,
  type GeneralStats,
  type GeoStats,
  type ProcessingStats,
  type RadioStats,
  type SsidStats,
  type Timeline,
} from '@makemywd/shared'
import type pg from 'pg'

// Statistiques (SPEC §4.2) : une requête SQL par onglet, sur les tables network / observation /
// source_file. Les jours sont comptés dans le fuseau `tz` (STATS_TZ).
// Réseaux « Wi-Fi » : net_type = 'wifi' ; « BT » : ble + bt ; « cellules » : gsm, lte, wcdma, cdma, nr.

const CELL_TYPES = `('gsm', 'lte', 'wcdma', 'cdma', 'nr')`
const LIMIT = 30

export async function generalStats(pool: pg.Pool, tz: string): Promise<GeneralStats> {
  const { rows } = await pool.query(
    `WITH d AS (SELECT (now() AT TIME ZONE $1)::date AS today),
     n AS (
       SELECT count(*) FILTER (WHERE net_type = 'wifi')::int AS wifi,
              count(*) FILTER (WHERE net_type IN ('ble', 'bt'))::int AS bt,
              count(*) FILTER (WHERE net_type IN ${CELL_TYPES})::int AS cells,
              count(*) FILTER (WHERE net_type = 'wifi' AND is_default_ssid(ssid))::int AS "defaultSsid",
              count(*) FILTER (WHERE net_type = 'wifi' AND robustness <= 1)::int AS fragile,
              count(*) FILTER (WHERE net_type = 'wifi'
                AND (first_seen AT TIME ZONE $1)::date = (SELECT today FROM d))::int AS "newToday",
              count(*) FILTER (WHERE net_type = 'wifi'
                AND (first_seen AT TIME ZONE $1)::date = (SELECT today FROM d) - 1)::int AS "newYesterday"
       FROM network),
     f AS (
       SELECT count(*) FILTER (WHERE status = 'done')::int AS "filesDone",
              count(*) FILTER (WHERE status = 'done'
                AND (uploaded_at AT TIME ZONE $1)::date = (SELECT today FROM d))::int AS "filesToday",
              count(*) FILTER (WHERE status = 'done'
                AND (uploaded_at AT TIME ZONE $1)::date = (SELECT today FROM d) - 1)::int AS "files1DayAgo",
              count(*) FILTER (WHERE status = 'done'
                AND (uploaded_at AT TIME ZONE $1)::date = (SELECT today FROM d) - 2)::int AS "files2DaysAgo",
              count(*) FILTER (WHERE status IN ('queued', 'parsing', 'recalc'))::int AS "filesQueued",
              max(coalesce(finished_at, uploaded_at)) FILTER (WHERE status = 'done') AS "lastImport"
       FROM source_file)
     SELECT to_char((SELECT today FROM d), 'YYYY-MM-DD') AS today, n.*, f.*,
            (SELECT count(*) FROM observation WHERE net_type = 'wifi')::int AS "wifiObservations"
     FROM n, f`,
    [tz],
  )
  const r = rows[0]
  const enc = await pool.query<{ key: Encryption; n: number }>(
    `SELECT encryption_category(security_level) AS key, count(*)::int AS n
     FROM network WHERE net_type = 'wifi' GROUP BY 1`,
  )
  const byKey = new Map(enc.rows.map((e) => [e.key, e.n]))
  const rob = await pool.query<{ level: number | null; n: number }>(
    `SELECT robustness AS level, count(*)::int AS n FROM network WHERE net_type = 'wifi'
     GROUP BY 1 ORDER BY 1 DESC NULLS LAST`,
  )
  // Les observations sans coordonnées sont rejetées à l'import : tout réseau a une position.
  return {
    today: r.today,
    timeZone: tz,
    wifi: r.wifi,
    wifiLocated: r.wifi,
    wifiObservations: r.wifiObservations,
    bt: r.bt,
    btLocated: r.bt,
    cells: r.cells,
    cellsLocated: r.cells,
    defaultSsid: r.defaultSsid,
    newToday: r.newToday,
    newTodayLocated: r.newToday,
    newYesterdayLocated: r.newYesterday,
    filesDone: r.filesDone,
    filesToday: r.filesToday,
    files1DayAgo: r.files1DayAgo,
    files2DaysAgo: r.files2DaysAgo,
    filesQueued: r.filesQueued,
    fragile: r.fragile,
    lastImport: r.lastImport ? new Date(r.lastImport).toISOString() : null,
    encryption: ENCRYPTIONS.map((key) => ({ key, n: byKey.get(key) ?? 0 })),
    robustness: rob.rows,
  }
}

export async function timeline(pool: pg.Pool, tz: string): Promise<Timeline> {
  const { rows } = await pool.query<{ day: string; key: Encryption; n: number }>(
    `WITH c AS (
       SELECT (first_seen AT TIME ZONE $1)::date AS day, encryption_category(security_level) AS key,
              count(*)::int AS n
       FROM network WHERE net_type = 'wifi' GROUP BY 1, 2)
     SELECT to_char(g.day, 'YYYY-MM-DD') AS day, c.key, coalesce(c.n, 0) AS n
     FROM generate_series((SELECT min(day) FROM c), (SELECT max(day) FROM c), interval '1 day') AS g(day)
     LEFT JOIN c ON c.day = g.day
     ORDER BY g.day`,
    [tz],
  )
  const days: string[] = []
  const daily: number[] = []
  const perDay: Record<Encryption, number>[] = []
  for (const r of rows) {
    if (days[days.length - 1] !== r.day) {
      days.push(r.day)
      daily.push(0)
      perDay.push(Object.fromEntries(ENCRYPTIONS.map((e) => [e, 0])) as Record<Encryption, number>)
    }
    const i = days.length - 1
    if (r.key) {
      daily[i] = (daily[i] ?? 0) + r.n
      ;(perDay[i] as Record<Encryption, number>)[r.key] += r.n
    }
  }
  const total: number[] = []
  const encryption = Object.fromEntries(ENCRYPTIONS.map((e) => [e, [] as number[]])) as Record<
    Encryption,
    number[]
  >
  const running = Object.fromEntries(ENCRYPTIONS.map((e) => [e, 0])) as Record<Encryption, number>
  let sum = 0
  daily.forEach((n, i) => {
    sum += n
    total.push(sum)
    for (const e of ENCRYPTIONS) {
      running[e] += perDay[i]?.[e] ?? 0
      encryption[e].push(sum ? Math.round((running[e] / sum) * 10000) / 100 : 0)
    }
  })
  return { days, daily, total, encryption, ...(await minuteSeries(pool, tz)) }
}

/** Séries à la minute : seules les minutes avec au moins un nouveau réseau Wi-Fi. */
async function minuteSeries(pool: pg.Pool, tz: string) {
  const { rows } = await pool.query<{ minute: string; key: Encryption; n: number }>(
    `SELECT to_char(date_trunc('minute', first_seen AT TIME ZONE $1), 'YYYY-MM-DD HH24:MI') AS minute,
            encryption_category(security_level) AS key, count(*)::int AS n
     FROM network WHERE net_type = 'wifi' AND first_seen IS NOT NULL
     GROUP BY 1, 2 ORDER BY 1`,
    [tz],
  )
  const minutes: string[] = []
  const perMinute: number[] = []
  const minuteTotal: number[] = []
  const minuteEncryption = Object.fromEntries(
    ENCRYPTIONS.map((e) => [e, [] as number[]]),
  ) as Record<Encryption, number[]>
  const running = Object.fromEntries(ENCRYPTIONS.map((e) => [e, 0])) as Record<Encryption, number>
  let sum = 0
  const flush = () => {
    minuteTotal.push(sum)
    for (const e of ENCRYPTIONS)
      minuteEncryption[e].push(sum ? Math.round((running[e] / sum) * 10000) / 100 : 0)
  }
  for (const r of rows) {
    if (!r.key) continue
    if (minutes[minutes.length - 1] !== r.minute) {
      if (minutes.length) flush()
      minutes.push(r.minute)
      perMinute.push(0)
    }
    perMinute[perMinute.length - 1] = (perMinute[perMinute.length - 1] ?? 0) + r.n
    running[r.key] += r.n
    sum += r.n
  }
  if (minutes.length) flush()
  return { minutes, perMinute, minuteTotal, minuteEncryption }
}

export async function ssidStats(pool: pg.Pool): Promise<SsidStats> {
  const [ssids, vendors, kinds, hidden] = await Promise.all([
    pool.query<Counted>(
      `SELECT ssid AS key, count(*)::int AS n FROM network
       WHERE net_type = 'wifi' AND coalesce(ssid, '') <> ''
       GROUP BY ssid ORDER BY n DESC, ssid LIMIT ${LIMIT}`,
    ),
    pool.query<Counted>(
      `SELECT oui_vendor AS key, count(*)::int AS n FROM network
       WHERE oui_vendor IS NOT NULL AND net_type NOT IN ${CELL_TYPES}
       GROUP BY oui_vendor ORDER BY n DESC, oui_vendor LIMIT ${LIMIT}`,
    ),
    pool.query<Counted<'universal' | 'local' | 'unknown'>>(
      `SELECT coalesce(mac_kind, 'unknown') AS key, count(*)::int AS n FROM network
       WHERE net_type NOT IN ${CELL_TYPES} GROUP BY 1 ORDER BY 1 DESC`,
    ),
    pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM network WHERE net_type = 'wifi' AND ssid IS NULL`,
    ),
  ])
  return {
    ssids: ssids.rows,
    vendors: vendors.rows,
    macKinds: kinds.rows,
    hidden: hidden.rows[0]?.n ?? 0,
  }
}

/** Classement des réseaux Wi-Fi (ADR-038). */
export async function classStats(pool: pg.Pool): Promise<ClassStats> {
  const [classes, hiddenClasses, hidden, operators, sources, guess] = await Promise.all([
    pool.query<Counted<DeviceClass>>(
      `SELECT coalesce(device_class, 'unknown') AS key, count(*)::int AS n FROM network
       WHERE net_type = 'wifi' GROUP BY 1 ORDER BY n DESC, key`,
    ),
    pool.query<Counted<DeviceClass>>(
      `SELECT coalesce(device_class, 'unknown') AS key, count(*)::int AS n FROM network
       WHERE net_type = 'wifi' AND ssid IS NULL GROUP BY 1 ORDER BY n DESC, key`,
    ),
    pool.query<{ n: number; parent: number }>(
      `SELECT count(*)::int AS n, count(parent_bssid)::int AS parent FROM network
       WHERE net_type = 'wifi' AND ssid IS NULL`,
    ),
    pool.query<Counted>(
      `SELECT coalesce(operator, 'none') AS key, count(*)::int AS n FROM network
       WHERE net_type = 'wifi' GROUP BY 1 ORDER BY (coalesce(operator, 'none') = 'none'), n DESC, key`,
    ),
    pool.query<{ key: string; ssid: number; sibling: number; vendor: number }>(
      `SELECT operator AS key,
              count(*) FILTER (WHERE operator_src = 'ssid')::int AS ssid,
              count(*) FILTER (WHERE operator_src = 'sibling')::int AS sibling,
              count(*) FILTER (WHERE operator_src = 'vendor')::int AS vendor
       FROM network WHERE net_type = 'wifi' AND operator IS NOT NULL
       GROUP BY 1 ORDER BY count(*) DESC, 1`,
    ),
    pool.query<{ sibling: number; cleared: number; none: number }>(
      `SELECT count(*) FILTER (WHERE vendor_guess_src = 'sibling')::int AS sibling,
              count(*) FILTER (WHERE vendor_guess_src = 'cleared')::int AS cleared,
              count(*) FILTER (WHERE vendor_guess IS NULL)::int AS none
       FROM network WHERE net_type = 'wifi' AND mac_kind = 'local' AND oui_vendor IS NULL`,
    ),
  ])
  return {
    classes: classes.rows,
    hiddenClasses: hiddenClasses.rows,
    hidden: hidden.rows[0]?.n ?? 0,
    hiddenWithParent: hidden.rows[0]?.parent ?? 0,
    operators: operators.rows,
    operatorSources: sources.rows,
    vendorGuess: guess.rows[0] ?? { sibling: 0, cleared: 0, none: 0 },
  }
}

/** Appareils Bluetooth (BLE et classique). */
export async function bleStats(pool: pg.Pool, tz: string): Promise<BleStats> {
  const BT = `net_type IN ('ble', 'bt')`
  const [counts, names, classes, rssi, days, kinds] = await Promise.all([
    pool.query<{ total: number; named: number }>(
      `SELECT count(*)::int AS total, count(ssid)::int AS named FROM network WHERE ${BT}`,
    ),
    pool.query<Counted>(
      `SELECT ssid AS key, count(*)::int AS n FROM network WHERE ${BT} AND ssid IS NOT NULL
       GROUP BY 1 ORDER BY n DESC, key LIMIT ${LIMIT}`,
    ),
    pool.query<Counted<DeviceClass>>(
      `SELECT coalesce(device_class, 'unknown') AS key, count(*)::int AS n FROM network
       WHERE ${BT} GROUP BY 1 ORDER BY n DESC, key`,
    ),
    pool.query<Counted>(
      `SELECT (floor(best_rssi / 10.0) * 10)::int::text AS key, count(*)::int AS n FROM network
       WHERE ${BT} GROUP BY floor(best_rssi / 10.0) ORDER BY floor(best_rssi / 10.0)`,
    ),
    pool.query<Counted>(
      `SELECT to_char((first_seen AT TIME ZONE $1)::date, 'YYYY-MM-DD') AS key, count(*)::int AS n
       FROM network WHERE ${BT} GROUP BY 1 ORDER BY 1`,
      [tz],
    ),
    pool.query<Counted>(
      `SELECT coalesce(nullif(auth_mode, ''), 'Non renseigné') AS key, count(*)::int AS n FROM network
       WHERE ${BT} GROUP BY 1 ORDER BY n DESC, key LIMIT ${LIMIT}`,
    ),
  ])
  return {
    total: counts.rows[0]?.total ?? 0,
    named: counts.rows[0]?.named ?? 0,
    names: names.rows,
    classes: classes.rows,
    rssi: rssi.rows,
    days: days.rows,
    kinds: kinds.rows,
  }
}

export async function radioStats(pool: pg.Pool): Promise<RadioStats> {
  const [channels, octets, apps] = await Promise.all([
    pool.query<{ key: number; n: number }>(
      `SELECT channel_code(channel, frequency) AS key, count(*)::int AS n FROM network
       WHERE net_type = 'wifi' AND channel IS NOT NULL GROUP BY 1 ORDER BY 1`,
    ),
    pool.query<Counted>(
      `SELECT upper(left(bssid, 2)) AS key, count(*)::int AS n FROM network
       WHERE net_type = 'wifi' AND bssid ~ '^[0-9A-Fa-f]{2}:' GROUP BY 1 ORDER BY 1`,
    ),
    pool.query<{ key: string; files: number; rows: number }>(
      `SELECT coalesce(nullif(device ->> 'appRelease', ''), 'Inconnue') AS key, count(*)::int AS files,
              sum(rows_accepted)::int AS rows
       FROM source_file WHERE status = 'done' GROUP BY 1 ORDER BY files DESC, key`,
    ),
  ])
  return {
    channels: channels.rows.map((r) => ({ key: String(r.key), n: r.n })),
    octets: octets.rows,
    apps: apps.rows,
  }
}

export async function geoStats(pool: pg.Pool): Promise<GeoStats> {
  const level = (col: string, lvl: string, limit = 200) =>
    pool.query<{ code: string; name: string; n: number }>(
      `SELECT n.${col} AS code, coalesce(a.name, n.${col}) AS name, count(*)::int AS n
       FROM network n LEFT JOIN admin_area a ON a.level = '${lvl}' AND a.code = n.${col}
       WHERE n.${col} IS NOT NULL
       GROUP BY n.${col}, a.name ORDER BY n DESC, name LIMIT ${limit}`,
    )
  const [countries, regions, departments, communes, outside] = await Promise.all([
    level('country_code', 'country'),
    level('region_code', 'region'),
    level('department_code', 'department'),
    level('commune_code', 'commune', 50),
    pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM network WHERE country_code IS NULL`),
  ])
  return {
    countries: countries.rows,
    regions: regions.rows,
    departments: departments.rows,
    communes: communes.rows,
    outside: outside.rows[0]?.n ?? 0,
  }
}

export async function deviceStats(pool: pg.Pool): Promise<DeviceStats> {
  const { rows } = await pool.query(
    `SELECT nullif(device ->> 'brand', '') AS brand, nullif(device ->> 'model', '') AS model,
            nullif(device ->> 'board', '') AS board, nullif(device ->> 'release', '') AS release,
            nullif(device ->> 'appRelease', '') AS "appRelease",
            count(*)::int AS files, sum(rows_accepted)::int AS rows, sum(new_networks)::int AS "newNetworks",
            min(uploaded_at) AS first, max(uploaded_at) AS last
     FROM source_file WHERE status = 'done'
     GROUP BY 1, 2, 3, 4, 5 ORDER BY files DESC, rows DESC`,
  )
  return {
    devices: rows.map((r) => ({
      ...r,
      key: [r.brand, r.model, r.board, r.release, r.appRelease].map((v) => v ?? '').join('|'),
      first: new Date(r.first).toISOString(),
      last: new Date(r.last).toISOString(),
    })),
  }
}

export async function processingStats(pool: pg.Pool): Promise<ProcessingStats> {
  const [files, rejects] = await Promise.all([
    pool.query(
      `SELECT id, filename, status, uploaded_at AS "uploadedAt", rows_total AS "rowsTotal",
              rows_accepted AS "rowsAccepted", rows_rejected AS "rowsRejected",
              rows_duplicate AS "rowsDuplicate", rows_per_sec AS "rowsPerSec",
              parse_ms AS "parseMs", recalc_ms AS "recalcMs"
       FROM source_file ORDER BY uploaded_at DESC, id DESC LIMIT 500`,
    ),
    pool.query<Counted>(
      `SELECT r.key, sum(r.value::int)::int AS n
       FROM source_file, jsonb_each_text(rejects_by_reason) r
       GROUP BY r.key ORDER BY n DESC, r.key`,
    ),
  ])
  return {
    files: files.rows.map((f) => ({ ...f, uploadedAt: new Date(f.uploadedAt).toISOString() })),
    rejects: rejects.rows,
  }
}
