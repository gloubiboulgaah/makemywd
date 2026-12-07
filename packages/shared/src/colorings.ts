// Dégradés de coloration (couleurs de données : réservées à la carte et aux graphiques, SPEC §6).
import type { Coloring } from './map.ts'

export type Stop = readonly [value: number, color: string]

// Chaque coloration a sa propre famille de teintes (ADR-023) : feu (scans), glace (réseaux),
// gris → blanc (signal), sable (QoS), catégoriel (canal), rouge → vert (robustesse).

/** Densité de scans : d = log2(scans) − (18 − niveau), voir scan_density. Peu violet → beaucoup jaune. */
export const DENSITY_STOPS: Stop[] = [
  [0, '#6a1bff'],
  [1, '#b31ee6'],
  [2, '#ff1f6e'],
  [3.25, '#ff4d1a'],
  [4.5, '#ff9a00'],
  [6, '#ffe81a'],
]

/** Densité de réseaux : dn = log2(réseaux) ramené à la cellule de 38 m. Épars bleu nuit → dense glace. */
export const NETWORK_STOPS: Stop[] = [
  [0, '#1a5577'],
  [2, '#1488b0'],
  [4, '#2cc4e6'],
  [6, '#d2f7ff'],
]

/** Signal moyen reçu (meilleur RSSI des réseaux, dBm) : faible gris → fort blanc. */
export const SIGNAL_STOPS: Stop[] = [
  [-95, '#4d5562'],
  [-80, '#7f8896'],
  [-65, '#bcc3cd'],
  [-45, '#ffffff'],
]

/** QoS 0 (estimation fragile) → 7 (sûre) : bronze → sable clair. */
export const QOS_STOPS: Stop[] = [
  [0, '#6b4420'],
  [2.5, '#a06c34'],
  [5, '#d8a462'],
  [7, '#f6dcb2'],
]

/** Colorations à dégradé continu : propriété de la cellule, paliers et libellés des extrémités. */
export const SEQUENTIAL: Partial<
  Record<Coloring, { prop: string; stops: Stop[]; ends: [string, string] }>
> = {
  density: { prop: 'd', stops: DENSITY_STOPS, ends: ['peu scanné', 'très scanné'] },
  networks: { prop: 'dn', stops: NETWORK_STOPS, ends: ['épars', 'dense'] },
  signal: { prop: 'r', stops: SIGNAL_STOPS, ends: ['−95 dBm', '−45 dBm'] },
  qos: { prop: 'q', stops: QOS_STOPS, ends: ['0', '7'] },
}

/** Sécurité et robustesse 0 (ouvert, le plus fragile) → 5 (WPA3/OWE, sans faille connue). */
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
/** Robustesse = niveau de sécurité moins les failles WPS et TKIP (network_robustness en SQL). */
export const ROBUSTNESS_LABELS = [
  'Ouvert',
  'WEP, ou cumul de failles',
  'WPA/TKIP, ou WPA2 + WPS',
  'WPA2-PSK sans faille',
  'WPA2-Enterprise, WPA2/WPA3',
  'WPA3-SAE, OWE',
] as const
/** Failles repérées dans la chaîne AuthMode (affichage). */
export function securityFlaws(auth: string | null | undefined): string[] {
  const a = (auth ?? '').toUpperCase()
  return [a.includes('WPS') && 'WPS', a.includes('TKIP') && 'TKIP'].filter((f): f is string =>
    Boolean(f),
  )
}

/** Canaux codés par bande (6 GHz = 1000 + canal) : bleu clair 2,4 GHz, orange 5 GHz, rose 6 GHz. */
export const CHANNEL_BANDS = [
  { label: '2,4 GHz', from: 1, to: 14, colors: ['#9fdcff', '#3d9bff'] },
  { label: '5 GHz', from: 32, to: 177, colors: ['#ffc070', '#ff6a00'] },
  { label: '6 GHz', from: 1001, to: 1233, colors: ['#ffb3e6', '#ff3dbb'] },
] as const
export const CHANNEL_UNKNOWN = '#6b7685'

const ramp = (stops: Stop[]) => stops.map(([, c]) => c)

export const COLORING_INFO: Record<
  Coloring,
  { label: string; description: string; ramp: string[] }
> = {
  density: { label: 'scans', description: 'Densité de scans', ramp: ramp(DENSITY_STOPS) },
  networks: { label: 'networks', description: 'Densité de réseaux', ramp: ramp(NETWORK_STOPS) },
  signal: { label: 'signal', description: 'Force du signal reçu', ramp: ramp(SIGNAL_STOPS) },
  qos: { label: 'QoS', description: 'Qualité de l’estimation', ramp: ramp(QOS_STOPS) },
  channel: {
    label: 'channel',
    description: 'Canal Wi-Fi, par bande',
    ramp: CHANNEL_BANDS.flatMap((b) => [...b.colors]),
  },
  security: {
    label: 'robustness',
    description: 'Robustesse : sécurité et failles',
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
