// Statistiques (SPEC §4.2) : types échangés entre l'API et la page /stats.
import type { DeviceClass } from './classes.ts'
import { SECURITY_COLORS, SECURITY_LABELS, SECURITY_UNKNOWN } from './colorings.ts'

/**
 * Catégories de chiffrement = les 6 niveaux de sécurité de la carte (ADR-010) + inconnu, du plus sûr
 * au plus fragile (ADR-039 : mêmes niveaux et mêmes couleurs que la coloration de la carte).
 */
export const ENCRYPTIONS = [
  'wpa3',
  'wpa2-ent',
  'wpa2-psk',
  'wpa',
  'wep',
  'open',
  'unknown',
] as const
export type Encryption = (typeof ENCRYPTIONS)[number]

/** Niveau de sécurité (0–5) d'une catégorie ; null = inconnu. */
export const ENCRYPTION_LEVEL: Record<Encryption, number | null> = {
  wpa3: 5,
  'wpa2-ent': 4,
  'wpa2-psk': 3,
  wpa: 2,
  wep: 1,
  open: 0,
  unknown: null,
}

const levelLabel = (e: Encryption) => {
  const l = ENCRYPTION_LEVEL[e]
  return l === null ? 'Inconnu' : (SECURITY_LABELS[l] ?? e)
}
export const ENCRYPTION_LABELS = Object.fromEntries(
  ENCRYPTIONS.map((e) => [e, levelLabel(e)]),
) as Record<Encryption, string>

/** Couleurs des catégories à partir des couleurs des niveaux (palette de la carte). */
export function encryptionColors(
  levels: readonly string[],
  unknown: string,
): Record<Encryption, string> {
  return Object.fromEntries(
    ENCRYPTIONS.map((e) => {
      const l = ENCRYPTION_LEVEL[e]
      return [e, l === null ? unknown : (levels[l] ?? unknown)]
    }),
  ) as Record<Encryption, string>
}

export const STATS_TABS = [
  'general',
  'ssids',
  'classes',
  'ble',
  'radio',
  'geo',
  'devices',
  'processing',
] as const
export type StatsTab = (typeof STATS_TABS)[number]

export type Counted<K extends string = string> = { key: K; label?: string; n: number }

export type GeneralStats = {
  /** Jour courant dans le fuseau des statistiques (YYYY-MM-DD). */
  today: string
  timeZone: string
  wifi: number
  wifiLocated: number
  wifiObservations: number
  bt: number
  btLocated: number
  cells: number
  cellsLocated: number
  defaultSsid: number
  newToday: number
  newTodayLocated: number
  newYesterdayLocated: number
  filesDone: number
  filesToday: number
  files1DayAgo: number
  files2DaysAgo: number
  filesQueued: number
  /** Wi-Fi ouverts ou fragiles (robustesse ≤ 1 : aucun chiffrement, WEP, ou affaibli par WPS/TKIP). */
  fragile: number
  /** Fin du dernier import terminé (ISO), null sans import. */
  lastImport: string | null
  encryption: Counted<Encryption>[]
  /** Robustesse (niveau moins failles WPS/TKIP, coloration de la carte) : 0–5, null = inconnue. */
  robustness: { level: number | null; n: number }[]
}

/** Séries quotidiennes continues (jours sans réseau inclus) des réseaux Wi-Fi nouveaux. */
export type Timeline = {
  days: string[]
  /** Nouveaux réseaux Wi-Fi du jour (date de première observation). */
  daily: number[]
  /** Total cumulé. */
  total: number[]
  /** Part (%) de chaque chiffrement dans le total cumulé à cette date. */
  encryption: Record<Encryption, number[]>
  /**
   * Détail à la minute (heure locale des statistiques, « AAAA-MM-JJ HH:MM ») : minutes où des
   * réseaux Wi-Fi ont été vus pour la première fois, nouveaux réseaux de la minute, cumul et parts de
   * chiffrement après elle.
   */
  minutes: string[]
  perMinute: number[]
  minuteTotal: number[]
  minuteEncryption: Record<Encryption, number[]>
}

export type SsidStats = {
  ssids: Counted[]
  vendors: Counted[]
  /** Adresses universelles (constructeur identifiable) / locales (souvent aléatoires). */
  macKinds: Counted<'universal' | 'local' | 'unknown'>[]
  hidden: number
}

/** Classement des réseaux (ADR-038). */
export type ClassStats = {
  /** Réseaux Wi-Fi par classe. */
  classes: Counted<DeviceClass>[]
  /** Réseaux Wi-Fi à SSID masqué par classe. */
  hiddenClasses: Counted<DeviceClass>[]
  hidden: number
  /** Réseaux masqués rattachés à un réseau nommé du même appareil. */
  hiddenWithParent: number
  /** Réseaux Wi-Fi par opérateur (clé `none` : aucun opérateur déduit). */
  operators: Counted[]
  /** Box par opérateur et par indice principal (SSID d'usine, réseau voisin, constructeur). */
  operatorSources: { key: string; ssid: number; sibling: number; vendor: number }[]
  /** Adresses locales (Wi-Fi) dont le constructeur a été déduit, par méthode. */
  vendorGuess: { sibling: number; cleared: number; none: number }
}

/** Appareils Bluetooth Low Energy et Bluetooth classique. */
export type BleStats = {
  total: number
  named: number
  names: Counted[]
  classes: Counted<DeviceClass>[]
  /** Meilleur signal reçu par tranche de 10 dBm (clé = borne basse, ex. « -70 »). */
  rssi: Counted[]
  /** Nouveaux appareils par jour (AAAA-MM-JJ). */
  days: Counted[]
  /** Champs AuthMode rencontrés (type d'appareil annoncé par l'application). */
  kinds: Counted[]
}

export type RadioStats = {
  /** Code de canal (6 GHz = 1000 + canal, voir channel_code) → réseaux Wi-Fi. */
  channels: Counted[]
  /** Premier octet de l'adresse MAC (Wi-Fi), « 00 » à « FF ». */
  octets: Counted[]
  /** Application source (appRelease du pré-en-tête) → fichiers et observations. */
  apps: { key: string; files: number; rows: number }[]
}

export type AreaCount = { code: string | null; name: string; n: number }
export type GeoStats = {
  countries: AreaCount[]
  regions: AreaCount[]
  departments: AreaCount[]
  communes: AreaCount[]
  outside: number
}

export type DeviceStats = {
  devices: {
    key: string
    brand: string | null
    model: string | null
    board: string | null
    release: string | null
    appRelease: string | null
    files: number
    rows: number
    newNetworks: number
    first: string
    last: string
  }[]
}

export type ProcessingStats = {
  files: {
    id: number
    filename: string
    status: string
    uploadedAt: string
    rowsTotal: number
    rowsAccepted: number
    rowsRejected: number
    rowsDuplicate: number
    rowsPerSec: number | null
    parseMs: number | null
    recalcMs: number | null
  }[]
  rejects: Counted[]
}

// Couleurs de données des statistiques (valeurs par défaut de la palette, réglable : ADR-041).
// Chiffrement : les couleurs des niveaux de la carte ; « inconnu » neutre.
export const ENCRYPTION_COLORS = encryptionColors(SECURITY_COLORS, SECURITY_UNKNOWN)
/** WiGLE : barres quotidiennes grises, total cumulé rouge. */
export const STATS_DAILY_COLOR = '#7d8899'
export const STATS_TOTAL_COLOR = '#ff4d4d'
/** Barres de classement (SSID, constructeurs, zones…). */
export const STATS_BAR_COLOR = '#3f6ea8'
export const MAC_KIND_COLORS = { universal: '#5aa9ff', local: '#ffb020', unknown: '#6b7685' }
/** Ordre catégoriel fixe (validé au skill dataviz sur --color-panel, CVD ΔE ≥ 11,1). « Autres » neutre. */
export const CATEGORICAL = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b'] as const
export const OTHER_COLOR = '#6b7685'
