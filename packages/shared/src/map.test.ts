import { describe, expect, it } from 'vitest'
import { channelColor, DENSITY_STOPS, rampColor } from './colorings.ts'
import { mapFilterSchema, mapStateSchema, mapStateToFilter } from './map.ts'

describe('mapFilterSchema', () => {
  it('accepte des filtres valides', () => {
    const f = {
      from: '2026-01-02',
      to: '2026-02-28',
      ssid: 'Free\n^SFR.*$',
      xssid: 'guest',
      bssid: '^00:25:df',
      sec: '0,3,u',
      cls: 'box,camera',
      types: 'wifi,ble',
      freenet: '1',
      v: '17',
    }
    expect(mapFilterSchema.parse(f)).toEqual(f)
  })
  it.each([
    [{ from: '2026-02-30' }],
    [{ from: '02/01/2026' }],
    [{ bssid: 'a\u0000b' }],
    [{ types: 'wifi,gsm' }],
    [{ freenet: 'yes' }],
    [{ ssid: Array.from({ length: 13 }, () => 'a').join('\n') }],
    [{ sec: '6' }],
    [{ cls: 'box,toaster' }],
    [{ inconnu: '1' }],
  ])('refuse %j', (f) => {
    expect(mapFilterSchema.safeParse(f).success).toBe(false)
  })
})

describe('mapStateToFilter', () => {
  it('omet les valeurs vides et les listes complètes', () => {
    expect(
      mapStateToFilter({
        ssid: ['  '],
        types: ['wifi', 'ble', 'cell'],
        freenet: false,
        sec: ['wpa3', 'wpa2-ent', 'wpa2-psk', 'wpa', 'wep', 'open', 'unknown'],
      }),
    ).toEqual({})
    expect(mapStateToFilter({ ssid: [' Box '], types: ['cell'], commercial: true })).toEqual({
      ssid: 'Box',
      types: 'cell',
      commercial: '1',
    })
  })
  it('termes inclus et exclus, jokers et expressions', () => {
    expect(mapStateToFilter({ ssid: ['SFR*', 'FREEBOX?1', '-*guest*'] })).toEqual({
      ssid: '^SFR.*$\n^FREEBOX.1$',
      xssid: '^.*guest.*$',
    })
    expect(mapStateToFilter({ bssid: ['^00:25', 'bad('], bssidRe: true })).toEqual({
      bssid: '^00:25',
    })
  })
  it('chiffrements et classes : niveaux, « none » si tout est décoché', () => {
    expect(mapStateToFilter({ sec: ['wpa2-psk', 'unknown'], cls: ['camera'] })).toEqual({
      sec: '3,u',
      cls: 'camera',
    })
    expect(mapStateToFilter({ sec: [], cls: [] })).toEqual({ sec: 'none', cls: 'none' })
  })
})

describe('mapStateSchema', () => {
  it('lit une ancienne recherche texte comme un terme', () => {
    expect(mapStateSchema.parse({ ssid: 'Livebox' }).ssid).toEqual(['Livebox'])
    expect(mapStateSchema.parse({ ssid: '' }).ssid).toEqual([])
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
