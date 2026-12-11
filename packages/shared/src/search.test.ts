import { describe, expect, it } from 'vitest'
import { regexError, splitTerms, termPattern } from './search.ts'

/** Applique un motif produit comme le ferait PostgreSQL (`~*`, insensible à la casse). */
const matches = (pattern: string, s: string) => new RegExp(pattern, 'i').test(s)

describe('termPattern — texte avec jokers', () => {
  it('SSID sans joker : contient, caractères spéciaux littéraux', () => {
    const p = termPattern('50%_off (1)', { kind: 'ssid', regex: false })
    expect(matches(p, 'Promo 50%_OFF (1) !')).toBe(true)
    expect(matches(p, '50%_off 1')).toBe(false)
  })
  it('* et ? : motif ancré sur tout le SSID', () => {
    const sfr = termPattern('SFR*', { kind: 'ssid', regex: false })
    expect(matches(sfr, 'SFR_A1B2')).toBe(true)
    expect(matches(sfr, 'sfr')).toBe(true)
    expect(matches(sfr, 'Mon SFR')).toBe(false)
    const fb = termPattern('FREEBOX?1', { kind: 'ssid', regex: false })
    expect(matches(fb, 'Freebox_1')).toBe(true)
    expect(matches(fb, 'FREEBOX1')).toBe(false)
    expect(matches(fb, 'FREEBOX_12')).toBe(false)
  })
  it('BSSID sans joker : préfixe, tirets et casse normalisés', () => {
    const p = termPattern('00-25-DF', { kind: 'bssid', regex: false })
    expect(matches(p, '00:25:df:01:02:03')).toBe(true)
    expect(matches(p, 'aa:00:25:df:00:00')).toBe(false)
  })
  it('BSSID avec jokers : ancré', () => {
    const p = termPattern('*:01', { kind: 'bssid', regex: false })
    expect(matches(p, 'aa:bb:cc:dd:ee:01')).toBe(true)
    expect(matches(p, 'aa:bb:cc:dd:01:ee')).toBe(false)
  })
})

describe('termPattern — expressions régulières', () => {
  it('transmet le motif tel quel', () => {
    expect(termPattern('^(Livebox|Orange)-[0-9A-F]{4}$', { kind: 'ssid', regex: true })).toBe(
      '^(Livebox|Orange)-[0-9A-F]{4}$',
    )
  })
  it('signale les motifs invalides', () => {
    expect(regexError('SFR(')).not.toBeNull()
    expect(regexError('[a-')).not.toBeNull()
    expect(regexError('^SFR_[0-9a-f]{4}$')).toBeNull()
  })
})

describe('splitTerms', () => {
  it('sépare inclusions et exclusions (préfixe « - »), ignore les vides', () => {
    expect(splitTerms(['SFR*', '-FREEBOX?1', '  ', '-'])).toEqual({
      include: ['SFR*'],
      exclude: ['FREEBOX?1'],
    })
  })
})
