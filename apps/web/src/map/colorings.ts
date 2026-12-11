import { type Coloring, mixColor, type Palette, paletteStops, type Stop } from '@makemywd/shared'
import type { ExpressionSpecification } from 'maplibre-gl'

const interpolate = (
  input: ExpressionSpecification,
  stops: readonly Stop[],
): ExpressionSpecification =>
  ['interpolate', ['linear'], input, ...stops.flat()] as ExpressionSpecification

/** Bornes des canaux par bande (6 GHz = 1000 + canal), dans l'ordre des couleurs de la palette. */
export const CHANNEL_RANGES = [
  [1, 14],
  [32, 177],
  [1001, 1233],
] as const

const channel = (p: Palette): ExpressionSpecification => {
  const ch: ExpressionSpecification = ['to-number', ['get', 'ch'], -1]
  const cases: unknown[] = []
  CHANNEL_RANGES.forEach(([from, to], i) => {
    const [a, b] = p.channel[i] ?? [p.unknown, p.unknown]
    cases.push(
      ['all', ['>=', ch, from], ['<=', ch, to]],
      interpolate(ch, [
        [from, a],
        [to, b],
      ]),
    )
  })
  return ['case', ...cases, p.unknown] as ExpressionSpecification
}

/**
 * Sécurité moyenne de la cellule (savg), interpolée entre les couleurs des niveaux ; une cellule
 * d'un seul réseau prend son niveau exact. La plus fragile (smin) colorerait presque toute cellule
 * dense en rouge (ADR-021).
 */
const securityAverage = (p: Palette): ExpressionSpecification => [
  'case',
  ['has', 'savg'],
  interpolate(
    ['to-number', ['get', 'savg'], 0],
    p.security.map((c, i) => [i, c] as const),
  ),
  p.unknown,
]

const PROPS: Partial<Record<Coloring, string>> = {
  density: 'd',
  networks: 'dn',
  signal: 'r',
  qos: 'q',
}

/**
 * Couleur de remplissage d'un carré. Changer de coloration ou de palette ne recharge pas les
 * tuiles : seule la propriété `fill-color` change (ADR-007).
 */
export function fillColor(coloring: Coloring, p: Palette): ExpressionSpecification {
  if (coloring === 'channel') return channel(p)
  if (coloring === 'security') return securityAverage(p)
  const stops = paletteStops(p, coloring)
  const prop = PROPS[coloring]
  if (!stops || !prop) throw new Error(`coloration inconnue : ${coloring}`)
  return interpolate(['to-number', ['get', prop], stops[0]?.[0] ?? 0], stops)
}

/** Couleur d'un canal codé (null → inconnu), avec la palette. */
export function paletteChannelColor(p: Palette, code: number | null | undefined): string {
  if (code == null) return p.unknown
  for (const [i, [from, to]] of CHANNEL_RANGES.entries()) {
    if (code >= from && code <= to) {
      const [a, b] = p.channel[i] ?? [p.unknown, p.unknown]
      const t = (code - from) / (to - from)
      return mixColor(a, b, t)
    }
  }
  return p.unknown
}
