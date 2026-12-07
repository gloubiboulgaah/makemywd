import {
  CELL_TOWER_COLOR,
  CHANNEL_BANDS,
  CHANNEL_UNKNOWN,
  type Coloring,
  DENSITY_STOPS,
  QOS_STOPS,
  SECURITY_COLORS,
  SECURITY_UNKNOWN,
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

/** Réseau individuel : son niveau exact. */
const securityLevel = (): ExpressionSpecification =>
  [
    'match',
    ['to-number', ['get', 'sec'], -1],
    ...SECURITY_COLORS.flatMap((c, i) => [i, c]),
    SECURITY_UNKNOWN,
  ] as unknown as ExpressionSpecification

/**
 * Cellule agrégée : sécurité moyenne (savg), interpolée entre les couleurs des niveaux.
 * La plus fragile (smin) colorerait presque toute cellule dense en rouge (ADR-021).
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
export function fillColor(
  coloring: Coloring,
  layer: 'cells' | 'networks',
): ExpressionSpecification {
  let expr: ExpressionSpecification
  switch (coloring) {
    case 'density':
      expr = interpolate(['to-number', ['get', 'd'], 0], DENSITY_STOPS)
      break
    case 'qos':
      expr = interpolate(['to-number', ['get', 'q'], 0], QOS_STOPS)
      break
    case 'channel':
      expr = channel()
      break
    case 'security':
      expr = layer === 'cells' ? securityAverage() : securityLevel()
      break
  }
  // Antennes cellulaires en bleu en vue individuelle, comme WiGLE.
  return layer === 'networks'
    ? ['case', ['==', ['get', 't'], 'cell'], CELL_TOWER_COLOR, expr]
    : expr
}
