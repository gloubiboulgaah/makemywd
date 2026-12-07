import { describe, expect, it } from 'vitest'
import { channelColor, DENSITY_STOPS, rampColor } from './colorings.ts'
import { mapFilterSchema, mapStateToFilter } from './map.ts'

describe('mapFilterSchema', () => {
  it('accepte des filtres valides', () => {
    const f = {
      from: '2026-01-02',
      to: '2026-02-28',
      ssid: 'Free',
      bssid: '00:25:DF',
      types: 'wifi,ble',
      freenet: '1',
      v: '17',
    }
    expect(mapFilterSchema.parse(f)).toEqual(f)
  })
  it.each([
    [{ from: '2026-02-30' }],
    [{ from: '02/01/2026' }],
    [{ bssid: "00'; DROP" }],
    [{ types: 'wifi,gsm' }],
    [{ freenet: 'yes' }],
    [{ ssid: 'x'.repeat(65) }],
    [{ inconnu: '1' }],
  ])('refuse %j', (f) => {
    expect(mapFilterSchema.safeParse(f).success).toBe(false)
  })
})

describe('mapStateToFilter', () => {
  it('omet les valeurs vides et les types complets', () => {
    expect(
      mapStateToFilter({ ssid: '  ', types: ['wifi', 'ble', 'cell'], freenet: false }),
    ).toEqual({})
    expect(mapStateToFilter({ ssid: ' Box ', types: ['cell'], commercial: true })).toEqual({
      ssid: 'Box',
      types: 'cell',
      commercial: '1',
    })
  })
})

describe('colorations', () => {
  it('interpole entre les paliers', () => {
    expect(rampColor(DENSITY_STOPS, -3)).toBe('#6a1bff')
    expect(rampColor(DENSITY_STOPS, 99)).toBe('#ffe81a')
    expect(
      rampColor(
        [
          [0, '#000000'],
          [10, '#ffffff'],
        ],
        5,
      ),
    ).toBe('#808080')
  })
  it('colore les canaux par bande', () => {
    expect(channelColor(1)).toBe('#9fdcff')
    expect(channelColor(177)).toBe('#ff6a00')
    expect(channelColor(1005)).not.toBe(channelColor(5))
    expect(channelColor(null)).toBe('#6b7685')
    expect(channelColor(20)).toBe('#6b7685')
  })
})
