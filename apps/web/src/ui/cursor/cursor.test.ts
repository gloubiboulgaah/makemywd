import { describe, expect, it } from 'vitest'
import { framePath, pixelPaths, REST } from './cursor.ts'
import { CURSOR_SIZE, CURSOR_TOP, FRAMES } from './frames.ts'

describe('framePath', () => {
  it('redonne les animations dessinées', () => {
    expect(framePath(3, 1)).toEqual([3, 4, 1])
    expect(framePath(1, 3)).toEqual([1, 4, 3])
    expect(framePath(3, 8)).toEqual([3, 4, 6, 7, 8])
    expect(framePath(8, 3)).toEqual([8, 7, 6, 4, 3])
    expect(framePath(1, 8)).toEqual([1, 6, 7, 8])
    expect(framePath(8, 1)).toEqual([8, 7, 6, 1])
    expect(framePath(5, 1)).toEqual([5, 4, 1])
    expect(framePath(1, 5)).toEqual([1, 4, 5])
  })

  it('clic et maintien : bascule directe', () => {
    expect(framePath(REST.hover, REST.click)).toEqual([1, 2])
    expect(framePath(REST.click, REST.hover)).toEqual([2, 1])
    expect(framePath(REST.pointer, REST.hold)).toEqual([3, 5])
    expect(framePath(REST.hold, REST.pointer)).toEqual([5, 3])
  })

  it('repart de la frame affichée si une animation est interrompue', () => {
    expect(framePath(4, 3)).toEqual([4, 3])
    expect(framePath(6, 1)).toEqual([6, 1])
    expect(framePath(3, 3)).toEqual([3])
  })
})

describe('pixelPaths', () => {
  it('un rectangle par suite de pixels de même couleur', () => {
    const p = pixelPaths(['.aab', '..a.'], 2)
    expect(p.get('a')).toBe('M1 2h2v1h-2zM2 3h1v1h-1z')
    expect(p.get('b')).toBe('M3 2h1v1h-1z')
  })
})

describe('frames', () => {
  it('8 frames carrées, le clic marque le pixel central', () => {
    expect(FRAMES).toHaveLength(8)
    for (const f of FRAMES) for (const row of f) expect(row).toHaveLength(CURSOR_SIZE)
    const c = (CURSOR_SIZE - 1) / 2
    expect(FRAMES[REST.click - 1]?.[c - CURSOR_TOP]?.[c]).not.toBe('.')
    expect(FRAMES[REST.hover - 1]?.[c - CURSOR_TOP]?.[c]).toBe('.')
  })
})
