// Dégradés de coloration (couleurs de données : réservées à la carte et aux graphiques, SPEC §6).
import type { Coloring } from './map.ts'

export type Stop = readonly [value: number, color: string]

/** Densité : d = log2(réseaux par cellule) ramené au zoom 13. Épars violet → dense jaune. */
export const DENSITY_STOPS: Stop[] = [
  [0, '#6a1bff'],
  [1, '#b31ee6'],
  [2, '#ff1f6e'],
  [3.25, '#ff4d1a'],
  [4.5, '#ff9a00'],
  [6, '#ffe81a'],
]

/** QoS 0 (rouge) → 7 (vert). */
export const QOS_STOPS: Stop[] = [
  [0, '#ff2a1a'],
  [2, '#ff8c1a'],
  [3.5, '#ffe81a'],
  [5, '#a6f01e'],
  [7, '#22e83a'],
]

/** Sécurité 0 (ouvert, le plus fragile) → 5 (WPA3/OWE). */
export const SECURITY_COLORS = [
  '#ff2a2a',
  '#ff5a1f',
  '#ff9a1a',
  '#ffe14a',
  '#9be86a',
  '#2fd35a',
] as const
export const SECURITY_UNKNOWN = '#6b7685'
export const SECURITY_LABELS = [
  'Ouvert',
  'WEP',
  'WPA / TKIP',
  'WPA2-PSK',
  'WPA2-Enterprise, WPA2/WPA3',
  'WPA3-SAE, OWE',
] as const

/** Canaux codés par bande (6 GHz = 1000 + canal) : bleu clair 2,4 GHz, orange 5 GHz, rose 6 GHz. */
export const CHANNEL_BANDS = [
  { label: '2,4 GHz', from: 1, to: 14, colors: ['#9fdcff', '#3d9bff'] },
  { label: '5 GHz', from: 32, to: 177, colors: ['#ffc070', '#ff6a00'] },
  { label: '6 GHz', from: 1001, to: 1233, colors: ['#ffb3e6', '#ff3dbb'] },
] as const
export const CHANNEL_UNKNOWN = '#6b7685'

/** Couleur des antennes cellulaires en vue individuelle (comme WiGLE : « cell tower: blue »). */
export const CELL_TOWER_COLOR = '#3b86f7'

export const COLORING_INFO: Record<
  Coloring,
  { label: string; description: string; ramp: string[] }
> = {
  density: {
    label: 'density',
    description: 'Densité de réseaux',
    ramp: [...DENSITY_STOPS].reverse().map(([, c]) => c),
  },
  qos: { label: 'QoS', description: 'Qualité de l’estimation', ramp: QOS_STOPS.map(([, c]) => c) },
  channel: {
    label: 'channel',
    description: 'Canal Wi-Fi, par bande',
    ramp: CHANNEL_BANDS.flatMap((b) => [...b.colors]),
  },
  security: {
    label: 'security',
    description: 'Fragilité de la sécurité',
    ramp: [...SECURITY_COLORS],
  },
}

const hex = (c: string) => [1, 3, 5].map((i) => Number.parseInt(c.slice(i, i + 2), 16))
/** Interpolation linéaire entre des paliers (même calcul que MapLibre `interpolate linear`). */
export function rampColor(stops: readonly Stop[], v: number): string {
  const first = stops[0]
  const last = stops[stops.length - 1]
  if (!first || !last) return '#000000'
  if (v <= first[0]) return first[1]
  if (v >= last[0]) return last[1]
  for (let i = 1; i < stops.length; i++) {
    const [b, cb] = stops[i] as Stop
    const [a, ca] = stops[i - 1] as Stop
    if (v <= b) {
      const t = (v - a) / (b - a)
      const [r1, g1, b1] = hex(ca)
      const [r2, g2, b2] = hex(cb)
      const mix = (x = 0, y = 0) => Math.round(x + (y - x) * t)
      return `#${[mix(r1, r2), mix(g1, g2), mix(b1, b2)].map((n) => n.toString(16).padStart(2, '0')).join('')}`
    }
  }
  return last[1]
}

/** Couleur d'un canal codé (null → inconnu). */
export function channelColor(code: number | null | undefined): string {
  if (code == null) return CHANNEL_UNKNOWN
  for (const b of CHANNEL_BANDS) {
    if (code >= b.from && code <= b.to) {
      return rampColor(
        [
          [b.from, b.colors[0]],
          [b.to, b.colors[1]],
        ],
        code,
      )
    }
  }
  return CHANNEL_UNKNOWN
}
