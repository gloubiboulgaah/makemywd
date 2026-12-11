import {
  cleanSsid,
  type NetType,
  type RejectReason,
  type SecurityLevel,
  securityLevel,
} from '@makemywd/shared'

export type ObservationRow = {
  bssid: string
  netType: NetType
  ssid: string | null
  authMode: string | null
  securityLevel: SecurityLevel | null
  seenAt: string
  channel: number | null
  frequency: number | null
  rssi: number
  lat: number
  lon: number
  alt: number | null
  accuracy: number | null
}

export type RowResult = ObservationRow | { reason: RejectReason }

export type ValidatorOptions = { maxAccuracyM: number; now?: () => number }

const TYPES: Record<string, NetType> = {
  WIFI: 'wifi',
  BLE: 'ble',
  BT: 'bt',
  GSM: 'gsm',
  LTE: 'lte',
  WCDMA: 'wcdma',
  CDMA: 'cdma',
  NR: 'nr',
}

const MIN_DATE = Date.UTC(2000, 0, 1)
const DAY_MS = 86_400_000

const toInt = (s: string | undefined) => {
  if (s === undefined || s.trim() === '') return null
  const n = Number(s)
  return Number.isInteger(n) ? n : null
}
const toFloat = (s: string | undefined) => {
  if (s === undefined || s.trim() === '') return null
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}
const toText = (s: string | undefined) => (s === undefined || s === '' ? null : s)

/** `FirstSeen` est en UTC : « AAAA-MM-JJ HH:MM:SS », ISO, ou epoch en millisecondes. */
function parseTimestamp(raw: string | undefined, now: number): string | null {
  const s = raw?.trim()
  if (!s) return null
  let ms: number
  if (/^\d{12,14}$/.test(s)) ms = Number(s)
  else {
    const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(\.\d+)?Z?$/.exec(s)
    if (!m) return null
    const [, y, mo, d, h, mi, se] = m.map(Number) as number[]
    ms = Date.UTC(y ?? 0, (mo ?? 1) - 1, d, h, mi, se)
    if (new Date(ms).getUTCDate() !== d) return null // 31 février, etc.
  }
  if (!Number.isFinite(ms) || ms < MIN_DATE || ms > now + DAY_MS) return null
  return new Date(Math.floor(ms / 1000) * 1000).toISOString().replace('.000Z', 'Z')
}

/** Construit un validateur de lignes à partir de l'en-tête (colonnes mappées par nom). */
export function createRowValidator(header: readonly string[], opts: ValidatorOptions) {
  const idx = new Map(header.map((h, i) => [h.trim().toLowerCase(), i]))
  const col = (name: string) => idx.get(name.toLowerCase()) ?? -1
  const c = {
    mac: col('MAC'),
    ssid: col('SSID'),
    auth: col('AuthMode'),
    seen: col('FirstSeen'),
    channel: col('Channel'),
    freq: col('Frequency'),
    rssi: col('RSSI'),
    lat: col('CurrentLatitude'),
    lon: col('CurrentLongitude'),
    alt: col('AltitudeMeters'),
    acc: col('AccuracyMeters'),
    type: col('Type'),
  }
  const lastRequired = Math.max(c.mac, c.seen, c.rssi, c.lat, c.lon)
  const now = opts.now ?? Date.now

  return function validate(f: readonly string[]): RowResult {
    if (f.length <= lastRequired) return { reason: 'truncated' }
    const get = (i: number) => (i >= 0 ? f[i] : undefined)

    const bssid = get(c.mac)?.trim().toLowerCase()
    if (!bssid) return { reason: 'missing_bssid' }

    const rawType = get(c.type)?.trim().toUpperCase() || 'WIFI'
    const netType = TYPES[rawType]
    if (!netType) return { reason: 'bad_type' }

    const seenAt = parseTimestamp(get(c.seen), now())
    if (!seenAt) return { reason: 'bad_timestamp' }

    const lat = toFloat(get(c.lat))
    const lon = toFloat(get(c.lon))
    if (lat === null || lon === null) return { reason: 'missing_coords' }
    if (lat === 0 && lon === 0) return { reason: 'zero_coords' }
    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return { reason: 'out_of_bounds' }

    const accuracy = toFloat(get(c.acc))
    if (accuracy !== null && accuracy > opts.maxAccuracyM) return { reason: 'low_accuracy' }

    const rssi = toInt(get(c.rssi))
    if (rssi === null || rssi >= 0 || rssi < -130) return { reason: 'bad_rssi' }

    const authMode = toText(get(c.auth))
    return {
      bssid,
      netType,
      ssid: cleanSsid(get(c.ssid)),
      authMode,
      securityLevel: netType === 'wifi' ? securityLevel(authMode) : null,
      seenAt,
      channel: toInt(get(c.channel)),
      frequency: toInt(get(c.freq)),
      rssi,
      lat,
      lon,
      alt: toFloat(get(c.alt)),
      accuracy,
    }
  }
}
