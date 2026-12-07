import type { ObservationRow } from './row.ts'

/** Colonnes de la table de staging, dans l'ordre d'écriture du COPY. */
export const STAGING_COLUMNS = [
  'bssid',
  'net_type',
  'ssid',
  'auth_mode',
  'security_level',
  'seen_at',
  'channel',
  'frequency',
  'rssi',
  'lat',
  'lon',
  'alt',
  'accuracy',
] as const

/** Champ CSV pour COPY : NULL = champ vide non quoté, texte toujours quoté (vide ≠ NULL). */
const field = (v: string | number | null) =>
  v === null ? '' : typeof v === 'number' ? String(v) : `"${v.replace(/"/g, '""')}"`

export function toCopyLine(r: ObservationRow): string {
  return `${[
    field(r.bssid),
    field(r.netType),
    field(r.ssid),
    field(r.authMode),
    field(r.securityLevel),
    field(r.seenAt),
    field(r.channel),
    field(r.frequency),
    field(r.rssi),
    field(r.lat),
    field(r.lon),
    field(r.alt),
    field(r.accuracy),
  ].join(',')}\n`
}
