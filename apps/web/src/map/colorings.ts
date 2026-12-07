import {
  CHANNEL_BANDS,
  CHANNEL_UNKNOWN,
  type Coloring,
  SECURITY_COLORS,
  SECURITY_UNKNOWN,
  SEQUENTIAL,
  type Stop,
} from '@makemywd/shared'
import type { ExpressionSpecification } from 'maplibre-gl'

const interpolate = (
  input: ExpressionSpecification,
  stops: readonly Stop[],
): ExpressionSpecification =>
  ['interpolate', ['linear'], input, ...stops.flat()] as ExpressionSpecification

const channel = (): ExpressionSpecification => {
  const ch: ExpressionSpecification = ['to-number', ['get', 'ch'], -1]
  const cases: unknown[] = []
  for (const b of CHANNEL_BANDS) {
    cases.push(
      ['all', ['>=', ch, b.from], ['<=', ch, b.to]],
      interpolate(ch, [
        [b.from, b.colors[0]],
        [b.to, b.colors[1]],
      ]),
    )
  }
  return ['case', ...cases, CHANNEL_UNKNOWN] as ExpressionSpecification
}

/**
 * Sécurité moyenne de la cellule (savg), interpolée entre les couleurs des niveaux ; une cellule
 * d'un seul réseau prend son niveau exact. La plus fragile (smin) colorerait presque toute cellule
 * dense en rouge (ADR-021).
 */
const securityAverage = (): ExpressionSpecification => [
  'case',
  ['has', 'savg'],
  interpolate(
    ['to-number', ['get', 'savg'], 0],
    SECURITY_COLORS.map((c, i) => [i, c] as const),
  ),
  SECURITY_UNKNOWN,
]

/**
 * Couleur de remplissage d'un carré. Changer de coloration ne recharge pas les tuiles :
 * seule la propriété `fill-color` change (ADR-007).
 */
export function fillColor(coloring: Coloring): ExpressionSpecification {
  if (coloring === 'channel') return channel()
  if (coloring === 'security') return securityAverage()
  const seq = SEQUENTIAL[coloring]
  if (!seq) throw new Error(`coloration inconnue : ${coloring}`)
  return interpolate(['to-number', ['get', seq.prop], seq.stops[0]?.[0] ?? 0], seq.stops)
}
