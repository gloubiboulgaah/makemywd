// Petits calculs de projection côté client (affichage et sélection uniquement ;
// les calculs géographiques sur les données restent en SQL).
const WORLD = 40075016.68557849
const HALF = WORLD / 2

export const toMercator = (lon: number, lat: number) => ({
  x: (lon * WORLD) / 360,
  y: (Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * WORLD) / (2 * Math.PI),
})

/** Niveau source des cellules (≈ 3 m en France) : au-delà, elles grossissent avec le zoom (ADR-023). */
export const SOURCE_LEVEL = 16

/** Zoom à partir duquel chaque réseau a son carré (ADR-034, 035). */
export const SQUARES_ZOOM = 16

/**
 * Côté réel au sol (m) d'une case de la grille des carrés : au zoom 16, 4 px (128 par tuile, la taille
 * d'une cellule de niveau 16) ; au-delà, 8 px (64 par tuile), deux fois plus fine à chaque zoom.
 */
export const groundSlotSize = (z: number, lat: number) =>
  groundCellSize(Math.max(z - 1, SOURCE_LEVEL), lat)

/** Niveau des cellules affichées à ce zoom (256 par tuile : niveau = zoom de tuile + 1). */
export const cellLevel = (zoom: number) => Math.min(Math.floor(zoom) + 1, SOURCE_LEVEL)

/** Côté d'une cellule agrégée en mètres Mercator au zoom de tuile z (128 cellules par tuile). */
export const cellSize = (z: number) => WORLD / 2 ** z / 128

/** Côté réel au sol (m) d'une cellule à cette latitude. */
export const groundCellSize = (z: number, lat: number) =>
  cellSize(z) * Math.cos((lat * Math.PI) / 180)

/** Identifiant z/cx/cy d'une cellule à partir de son polygone (coordonnées lon/lat). */
export function cellIdFromPolygon(ring: number[][]): string | null {
  const pts = ring.map(([lon = 0, lat = 0]) => toMercator(lon, lat))
  const xs = pts.map((p) => p.x)
  const ys = pts.map((p) => p.y)
  const side = Math.max(...xs) - Math.min(...xs)
  if (!(side > 0)) return null
  const z = Math.round(Math.log2(WORLD / 128 / side))
  const size = cellSize(z)
  const cx = Math.floor(((Math.min(...xs) + Math.max(...xs)) / 2 + HALF) / size)
  const cy = Math.floor(((Math.min(...ys) + Math.max(...ys)) / 2 + HALF) / size)
  return `${z}/${cx}/${cy}`
}

/** « 45.75, 4.85 » ou « 45.75 4.85 » → coordonnées, sinon null. */
export function parseLatLon(s: string): { lat: number; lon: number } | null {
  const m = s.trim().match(/^(-?\d+(?:\.\d+)?)\s*[,; ]\s*(-?\d+(?:\.\d+)?)$/)
  if (!m) return null
  const lat = Number(m[1])
  const lon = Number(m[2])
  return Math.abs(lat) <= 85 && Math.abs(lon) <= 180 ? { lat, lon } : null
}
