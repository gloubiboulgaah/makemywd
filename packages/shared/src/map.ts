import { z } from 'zod'

/** Date au format AAAA-MM-JJ, valide au calendrier. */
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(
    (s) =>
      !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) &&
      new Date(`${s}T00:00:00Z`).toISOString().startsWith(s),
  )

export const NET_GROUPS = ['wifi', 'ble', 'cell'] as const
export type NetGroup = (typeof NET_GROUPS)[number]
export const NET_GROUP_LABELS: Record<NetGroup, string> = {
  wifi: 'Wi-Fi',
  ble: 'BLE',
  cell: 'Cellule',
}

/**
 * Filtres de la carte, tels qu'ils passent dans l'URL des tuiles (/tiles/networks/z/x/y?…)
 * et de la liste d'une cellule. Tout est chaîne : Martin transmet la query string en JSON.
 */
export const mapFilterSchema = z
  .object({
    from: isoDate.optional(),
    to: isoDate.optional(),
    ssid: z.string().trim().max(64).optional(),
    bssid: z
      .string()
      .trim()
      .regex(/^[0-9A-Za-z:._-]{1,32}$/)
      .optional(),
    types: z
      .string()
      .regex(new RegExp(`^(${NET_GROUPS.join('|')})(,(${NET_GROUPS.join('|')}))*$`))
      .optional(),
    freenet: z.enum(['0', '1']).optional(),
    commercial: z.enum(['0', '1']).optional(),
    /** Version des données : invalide les caches de tuiles après un import. */
    v: z
      .string()
      .regex(/^\d{1,16}$/)
      .optional(),
  })
  .strict()
export type MapFilter = z.infer<typeof mapFilterSchema>

export const COLORINGS = ['density', 'networks', 'signal', 'qos', 'channel', 'security'] as const
export type Coloring = (typeof COLORINGS)[number]
export const VIEWS = ['nightvision', 'standard'] as const
export type MapView = (typeof VIEWS)[number]

/** État complet de la carte, reflété dans l'URL (favoris) et enregistrable par défaut. */
export const mapStateSchema = z.object({
  lat: z.number().min(-85).max(85).optional(),
  lon: z.number().min(-180).max(180).optional(),
  z: z.number().min(0).max(22).optional(),
  coloring: z.enum(COLORINGS).optional(),
  view: z.enum(VIEWS).optional(),
  labels: z.boolean().optional(),
  /** Tracé des routes du fond (lignes, lueur, noms) ; affiché par défaut. */
  roads: z.boolean().optional(),
  ssid: z.string().max(64).optional(),
  bssid: z.string().max(32).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  types: z.array(z.enum(NET_GROUPS)).optional(),
  freenet: z.boolean().optional(),
  commercial: z.boolean().optional(),
})
export type MapState = z.infer<typeof mapStateSchema>

/** Filtres de l'état de carte → paramètres de tuile (sans valeurs vides). */
export function mapStateToFilter(s: MapState): MapFilter {
  const f: MapFilter = {}
  if (s.from) f.from = s.from
  if (s.to) f.to = s.to
  if (s.ssid?.trim()) f.ssid = s.ssid.trim()
  if (s.bssid?.trim()) f.bssid = s.bssid.trim()
  if (s.types && s.types.length > 0 && s.types.length < NET_GROUPS.length)
    f.types = s.types.join(',')
  if (s.freenet) f.freenet = '1'
  if (s.commercial) f.commercial = '1'
  return f
}

export type MapMeta = {
  /** Première et dernière observation (AAAA-MM-JJ), null sans données. */
  dateMin: string | null
  dateMax: string | null
  /** Emprise des réseaux [ouest, sud, est, nord], null sans données. */
  bounds: [number, number, number, number] | null
  networks: number
  version: string
  individualZoom: number
  defaults: MapState
  basemapUrl: string
  geocoderEnabled: boolean
}

export type NetworkCluster = {
  clusterNo: number
  lat: number
  lon: number
  obsCount: number
  firstSeen: string
  lastSeen: string
  isBest: boolean
}

export type NetworkDetail = {
  bssid: string
  netType: string
  ssid: string | null
  authMode: string | null
  securityLevel: number | null
  /** Niveau de sécurité diminué des failles WPS / TKIP (0–5). */
  robustness: number | null
  channel: number | null
  frequency: number | null
  bestRssi: number
  qos: number
  obsCount: number
  sessionCount: number
  dayCount: number
  firstSeen: string
  lastSeen: string
  lat: number
  lon: number
  /** Dispersion a posteriori de la position estimée par le signal (m, 1 σ) ; null = barycentre. */
  geoSigma: number | null
  ouiVendor: string | null
  macKind: 'universal' | 'local' | null
  moved: boolean
  isCommercial: boolean
  commune: string | null
  department: string | null
  clusters: NetworkCluster[]
  files: { id: number; filename: string }[]
}

export type NetworkListItem = {
  bssid: string
  ssid: string | null
  netType: string
  securityLevel: number | null
  channel: number | null
  qos: number
  lastSeen: string
}

export type NetworkList = { total: number; items: NetworkListItem[] }

export type GeocodeResult = {
  label: string
  lat: number
  lon: number
  bbox: [number, number, number, number] | null
}
