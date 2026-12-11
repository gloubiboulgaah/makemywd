// Palette réglable (ADR-041) : couleurs de données de la carte (colorations, routes) et des
// statistiques. Les valeurs par défaut sont les constantes de colorings.ts et stats.ts ; la page
// Paramètres enregistre seulement les couleurs modifiées (app_setting « palette »).
import { z } from 'zod'
import {
  CHANNEL_BANDS,
  DENSITY_STOPS,
  NETWORK_STOPS,
  QOS_STOPS,
  SECURITY_COLORS,
  SECURITY_UNKNOWN,
  type Stop,
} from './colorings.ts'
import type { Coloring } from './map.ts'
import {
  CATEGORICAL,
  MAC_KIND_COLORS,
  OTHER_COLOR,
  STATS_BAR_COLOR,
  STATS_DAILY_COLOR,
  STATS_TOTAL_COLOR,
} from './stats.ts'

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/)
const hexes = (n: number) => z.array(hex).length(n)

export const paletteSchema = z.object({
  density: hexes(DENSITY_STOPS.length),
  networks: hexes(NETWORK_STOPS.length),
  signal: hexes(4),
  qos: hexes(QOS_STOPS.length),
  /** Par bande (2,4 / 5 / 6 GHz) : couleur du premier et du dernier canal. */
  channel: z.array(z.tuple([hex, hex])).length(CHANNEL_BANDS.length),
  /** Sécurité et robustesse 0 (ouvert) → 5 (WPA3/OWE). */
  security: hexes(SECURITY_COLORS.length),
  unknown: hex,
  /** Couleur principale des routes (autoroutes) ; les autres routes en sont des nuances. */
  roads: z.object({ nightvision: hex, standard: hex }),
  stats: z.object({
    daily: hex,
    total: hex,
    bar: hex,
    categorical: hexes(CATEGORICAL.length),
    other: hex,
    macUniversal: hex,
    macLocal: hex,
  }),
})
export type Palette = z.infer<typeof paletteSchema>

/** Surcharges enregistrées : chaque groupe est optionnel. */
export const paletteOverrideSchema = paletteSchema
  .extend({
    roads: paletteSchema.shape.roads.partial(),
    stats: paletteSchema.shape.stats.partial(),
  })
  .partial()
export type PaletteOverride = z.infer<typeof paletteOverrideSchema>

const colors = (stops: readonly Stop[]) => stops.map(([, c]) => c)

/** Autoroutes des fonds Nightvision et Standard (basemap.ts). */
export const DEFAULT_ROAD_COLORS = { nightvision: '#4d95ff', standard: '#f2c66d' } as const

export const DEFAULT_PALETTE: Palette = {
  density: colors(DENSITY_STOPS),
  networks: colors(NETWORK_STOPS),
  signal: ['#4d5562', '#7f8896', '#bcc3cd', '#ffffff'],
  qos: colors(QOS_STOPS),
  channel: CHANNEL_BANDS.map((b) => [b.colors[0], b.colors[1]] as [string, string]),
  security: [...SECURITY_COLORS],
  unknown: SECURITY_UNKNOWN,
  roads: { ...DEFAULT_ROAD_COLORS },
  stats: {
    daily: STATS_DAILY_COLOR,
    total: STATS_TOTAL_COLOR,
    bar: STATS_BAR_COLOR,
    categorical: [...CATEGORICAL],
    other: OTHER_COLOR,
    macUniversal: MAC_KIND_COLORS.universal,
    macLocal: MAC_KIND_COLORS.local,
  },
}

/** Palette effective : valeurs par défaut, remplacées par les surcharges valides. */
export function resolvePalette(override: unknown): Palette {
  const o = paletteOverrideSchema.safeParse(override)
  if (!o.success) return DEFAULT_PALETTE
  const { roads, stats, ...rest } = o.data
  return {
    ...DEFAULT_PALETTE,
    ...rest,
    roads: { ...DEFAULT_PALETTE.roads, ...roads },
    stats: { ...DEFAULT_PALETTE.stats, ...stats },
  }
}

/** Valeurs des paliers des colorations continues (les couleurs viennent de la palette). */
const STOP_VALUES: Record<'density' | 'networks' | 'signal' | 'qos', number[]> = {
  density: DENSITY_STOPS.map(([v]) => v),
  networks: NETWORK_STOPS.map(([v]) => v),
  signal: [-95, -80, -65, -45],
  qos: QOS_STOPS.map(([v]) => v),
}

/** Paliers d'une coloration continue avec les couleurs de la palette. */
export function paletteStops(p: Palette, coloring: Coloring): Stop[] | null {
  if (!(coloring in STOP_VALUES)) return null
  const key = coloring as keyof typeof STOP_VALUES
  return STOP_VALUES[key].map((v, i) => [v, p[key][i] ?? '#000000'] as const)
}

/** Couleurs d'une coloration pour sa légende (rampe affichée). */
export function paletteRamp(p: Palette, coloring: Coloring): string[] {
  if (coloring === 'channel') return p.channel.flat()
  if (coloring === 'security') return [...p.security]
  return (paletteStops(p, coloring) ?? []).map(([, c]) => c)
}

/** Mélange linéaire de deux couleurs #rrggbb (t = 0 → a, 1 → b). */
export function mixColor(a: string, b: string, t: number): string {
  const ch = (c: string, i: number) => Number.parseInt(c.slice(1 + 2 * i, 3 + 2 * i), 16)
  return `#${[0, 1, 2]
    .map((i) =>
      Math.round(ch(a, i) + (ch(b, i) - ch(a, i)) * t)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`
}
