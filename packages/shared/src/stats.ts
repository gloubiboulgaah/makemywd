// Statistiques (SPEC §4.2) : types échangés entre l'API et la page /stats.

/** Catégories de chiffrement, dans l'ordre de l'anneau WiGLE. */
export const ENCRYPTIONS = ['wpa3', 'wpa2', 'wpa', 'wep', 'unknown', 'none'] as const
export type Encryption = (typeof ENCRYPTIONS)[number]

export const ENCRYPTION_LABELS: Record<Encryption, string> = {
  wpa3: 'WPA3',
  wpa2: 'WPA2',
  wpa: 'WPA',
  wep: 'WEP',
  unknown: 'Inconnu',
  none: 'Aucun',
}

export const STATS_TABS = ['general', 'ssids', 'radio', 'geo', 'devices', 'processing'] as const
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

// Couleurs de données des statistiques. Chiffrement : même échelle ordinale rouge → vert que la
// sécurité, validée au skill dataviz (CVD ΔE ≥ 11,8, vision normale ≥ 15,4) ; « inconnu » neutre.
export const ENCRYPTION_COLORS: Record<Encryption, string> = {
  wpa3: '#0e8f4a',
  wpa2: '#6cd14e',
  wpa: '#fff15c',
  wep: '#ffb020',
  unknown: '#6b7685',
  none: '#d40f35',
}
/** WiGLE : barres quotidiennes grises, total cumulé rouge. */
export const STATS_DAILY_COLOR = '#7d8899'
export const STATS_TOTAL_COLOR = '#ff4d4d'
/** Barres de classement (SSID, constructeurs, zones…). */
export const STATS_BAR_COLOR = '#3f6ea8'
export const MAC_KIND_COLORS = { universal: '#5aa9ff', local: '#ffb020', unknown: '#6b7685' }
/** Ordre catégoriel fixe (validé au skill dataviz sur --color-panel, CVD ΔE ≥ 11,1). « Autres » neutre. */
export const CATEGORICAL = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b'] as const
export const OTHER_COLOR = '#6b7685'
