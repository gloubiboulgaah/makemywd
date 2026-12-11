import { describe, expect, it } from 'vitest'
import {
  cellIdFromPolygon,
  cellLevel,
  cellSize,
  groundSlotSize,
  parseLatLon,
  SOURCE_LEVEL,
  toMercator,
} from './geo.ts'

describe('geo', () => {
  it('retrouve la cellule à partir de son polygone', () => {
    const z = 12
    const size = cellSize(z)
    const cx = 270_000
    const cy = 300_000
    const H = 20037508.342789244
    const toLonLat = (x: number, y: number) => [
      (x / H) * 180,
      (Math.atan(Math.exp((y / H) * Math.PI)) * 360) / Math.PI - 90,
    ]
    const x0 = cx * size - H
    const y0 = cy * size - H
    const ring = [
      toLonLat(x0, y0),
      toLonLat(x0 + size, y0),
      toLonLat(x0 + size, y0 + size),
      toLonLat(x0, y0 + size),
      toLonLat(x0, y0),
    ]
    expect(cellIdFromPolygon(ring)).toBe(`${z}/${cx}/${cy}`)
  })
  it('projette en Web Mercator', () => {
    expect(toMercator(180, 0).x).toBeCloseTo(20037508.34, 1)
    expect(toMercator(0, 0).y).toBeCloseTo(0, 6)
  })
  it('lit des coordonnées saisies', () => {
    expect(parseLatLon('45.75, 4.85')).toEqual({ lat: 45.75, lon: 4.85 })
    expect(parseLatLon('-33.9 18.4')).toEqual({ lat: -33.9, lon: 18.4 })
    expect(parseLatLon('Lyon')).toBeNull()
    expect(parseLatLon('95, 4')).toBeNull()
  })
})

describe('cellLevel', () => {
  it('niveau = zoom de tuile + 1, plafonné au niveau source', () => {
    expect(cellLevel(12.6)).toBe(13)
    expect(cellLevel(15)).toBe(16)
    expect(cellLevel(19.2)).toBe(SOURCE_LEVEL)
  })

  it('case : 128 par tuile au zoom 16, puis 64, deux fois plus fine à chaque zoom', () => {
    expect(groundSlotSize(16, 0)).toBeCloseTo(40075016.68557849 / 2 ** 16 / 128, 6)
    expect(groundSlotSize(17, 0)).toBeCloseTo(40075016.68557849 / 2 ** 17 / 64, 6)
    expect(groundSlotSize(17, 0)).toBeCloseTo(groundSlotSize(16, 0), 9)
    expect(groundSlotSize(18, 0)).toBeCloseTo(groundSlotSize(17, 0) / 2, 9)
  })
})
