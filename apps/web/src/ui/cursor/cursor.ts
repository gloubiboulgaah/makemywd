// Curseur dessiné (ADR-036) : états, enchaînement des frames et tracé des pixels.

export type CursorState = 'pointer' | 'hover' | 'click' | 'hold' | 'type'

/** Frame affichée au repos dans chaque état (numérotation du fichier Pixilart, à partir de 1). */
export const REST: Record<CursorState, number> = {
  hover: 1,
  click: 2,
  pointer: 3,
  hold: 5,
  type: 8,
}

/** Durée d'une frame intermédiaire (ms). */
export const FRAME_MS = 60

/**
 * Frames voisines. Le plus court chemin dans ce graphe redonne chaque animation : pointer → hover
 * 3,4,1 ; pointer → type 3,4,6,7,8 ; hover → type 1,6,7,8 ; hold → hover 5,4,1 ; et leurs inverses.
 * 1–2 (clic) et 3–5 (maintien) sont des bascules directes. Une animation interrompue repart de la frame
 * affichée.
 */
const EDGES: readonly (readonly [number, number])[] = [
  [3, 4],
  [4, 1],
  [4, 6],
  [6, 7],
  [7, 8],
  [1, 6],
  [4, 5],
  [1, 2],
  [3, 5],
]

/** Frames à afficher pour aller de `from` à `to`, `from` et `to` compris (plus court chemin). */
export function framePath(from: number, to: number): number[] {
  const prev = new Map<number, number>([[from, from]])
  const queue = [from]
  while (queue.length) {
    const f = queue.shift() as number
    if (f === to) break
    const next = EDGES.flatMap(([a, b]) => (a === f ? [b] : b === f ? [a] : [])).sort(
      (a, b) => a - b,
    )
    for (const n of next)
      if (!prev.has(n)) {
        prev.set(n, f)
        queue.push(n)
      }
  }
  if (!prev.has(to)) return [to]
  const path = [to]
  while (path[0] !== from) path.unshift(prev.get(path[0] as number) as number)
  return path
}

/**
 * Tracé SVG d'une grille de pixels, un par couleur : chaque suite de pixels de même couleur sur une
 * ligne devient un rectangle. `top` décale les lignes (grilles recadrées).
 */
export function pixelPaths(rows: readonly string[], top = 0): Map<string, string> {
  const paths = new Map<string, string>()
  rows.forEach((row, y) => {
    for (const m of row.matchAll(/([^.])\1*/g)) {
      const k = m[1] as string
      const n = m[0].length
      paths.set(k, `${paths.get(k) ?? ''}M${m.index} ${y + top}h${n}v1h-${n}z`)
    }
  })
  return paths
}
