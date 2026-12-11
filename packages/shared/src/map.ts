import { z } from 'zod'
import { DEVICE_CLASSES } from './classes.ts'
import { MAX_TERM_LENGTH, MAX_TERMS, regexError, splitTerms, termPattern } from './search.ts'
import { ENCRYPTION_LEVEL, ENCRYPTIONS } from './stats.ts'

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

/** Motifs d'expression régulière séparés par des retours à la ligne (ADR-037). */
const patternList = z
  .string()
  .max(MAX_TERMS * (MAX_TERM_LENGTH * 2 + 4))
  // biome-ignore lint/suspicious/noControlCharactersInRegex: refuse les caractères de contrôle, sauf \n.
  .regex(/^[^\x00-\x09\x0b-\x1f\x7f]*$/)
  .refine((s) => s.split('\n').length <= MAX_TERMS)

/** Niveaux de sécurité Wi-Fi affichés : 0–5 et « u » (inconnu). */
const SEC_KEYS = ['0', '1', '2', '3', '4', '5', 'u'] as const
/** Liste de clés séparées par des virgules ; « none » = aucune (rien ne passe). */
const listOf = (keys: readonly string[]) =>
  z.string().regex(new RegExp(`^(none|(${keys.join('|')})(,(${keys.join('|')}))*)$`))

/**
 * Filtres de la carte, tels qu'ils passent dans l'URL des tuiles (/tiles/networks/z/x/y?…)
 * et de la liste d'une cellule. Tout est chaîne : Martin transmet la query string en JSON.
 */
export const mapFilterSchema = z
  .object({
    from: isoDate.optional(),
    to: isoDate.optional(),
    /** SSID : motifs à inclure (l'un d'eux) et à exclure (aucun), voir search.ts. */
    ssid: patternList.optional(),
    xssid: patternList.optional(),
    bssid: patternList.optional(),
    xbssid: patternList.optional(),
    /** Réseaux Wi-Fi des niveaux de sécurité listés seulement (les autres types passent). */
    sec: listOf(SEC_KEYS).optional(),
    /** Réseaux des classes listées seulement (cellules sans classe : passent). */
    cls: listOf(DEVICE_CLASSES).optional(),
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

const terms = z.preprocess(
  (v) => (typeof v === 'string' ? (v.trim() ? [v] : []) : v),
  z.array(z.string().max(MAX_TERM_LENGTH + 1)).max(MAX_TERMS),
)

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
  /** Termes de recherche (« -X » exclut X) ; une chaîne seule (anciens favoris) vaut un terme. */
  ssid: terms.optional(),
  ssidRe: z.boolean().optional(),
  bssid: terms.optional(),
  bssidRe: z.boolean().optional(),
  /** Chiffrements Wi-Fi affichés ; absent = tous. */
  sec: z.array(z.enum(ENCRYPTIONS)).optional(),
  /** Classes affichées ; absent = toutes. */
  cls: z.array(z.enum(DEVICE_CLASSES)).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  types: z.array(z.enum(NET_GROUPS)).optional(),
  freenet: z.boolean().optional(),
  commercial: z.boolean().optional(),
})
export type MapState = z.infer<typeof mapStateSchema>

/** Termes → motifs (les expressions invalides sont ignorées), séparés par « \n ». */
function patterns(list: readonly string[], kind: 'ssid' | 'bssid', regex: boolean) {
  const out = list
    .map((t) => termPattern(t, { kind, regex }))
    .filter((p) => p && regexError(p) === null)
  return out.length ? out.join('\n') : undefined
}

/** Filtres de l'état de carte → paramètres de tuile (sans valeurs vides). */
export function mapStateToFilter(s: MapState): MapFilter {
  const f: MapFilter = {}
  if (s.from) f.from = s.from
  if (s.to) f.to = s.to
  for (const kind of ['ssid', 'bssid'] as const) {
    const { include, exclude } = splitTerms(s[kind] ?? [])
    const re = Boolean(kind === 'ssid' ? s.ssidRe : s.bssidRe)
    const inc = patterns(include, kind, re)
    const exc = patterns(exclude, kind, re)
    if (inc) f[kind] = inc
    if (exc) f[kind === 'ssid' ? 'xssid' : 'xbssid'] = exc
  }
  if (s.sec && s.sec.length < ENCRYPTIONS.length)
    f.sec = s.sec.map((e) => String(ENCRYPTION_LEVEL[e] ?? 'u')).join(',') || 'none'
  if (s.cls && s.cls.length < DEVICE_CLASSES.length) f.cls = s.cls.join(',') || 'none'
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
  /** Constructeur déduit d'une adresse locale (ADR-038) : d'un réseau voisin, ou bit local effacé. */
  vendorGuess: string | null
  vendorGuessSrc: 'sibling' | 'cleared' | null
  macKind: 'universal' | 'local' | null
  deviceClass: string | null
  operator: string | null
  operatorSrc: 'ssid' | 'sibling' | 'vendor' | null
  /** Réseau nommé du même appareil auquel un réseau masqué est rattaché. */
  parent: { bssid: string; ssid: string | null } | null
  /** Autres réseaux Wi-Fi du même appareil (mêmes octets 2 à 5, dernier octet ± 16). */
  siblings: { bssid: string; ssid: string | null; securityLevel: number | null }[]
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
  deviceClass: string | null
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
