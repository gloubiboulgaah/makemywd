import { describe, expect, it } from 'vitest'
import { securityLevel } from './security.ts'

describe('securityLevel', () => {
  it.each([
    // 0 — ouvert
    ['[ESS]', 0],
    ['[IBSS]', 0],
    ['OPEN', 0],
    // 1 — WEP
    ['[WEP]', 1],
    ['[WEP][ESS]', 1],
    // 2 — WPA / TKIP
    ['[WPA-PSK-TKIP][ESS]', 2],
    ['[WPA-PSK-CCMP+TKIP][WPA2-PSK-CCMP+TKIP][ESS]', 2],
    ['[WPA2-PSK-TKIP][ESS]', 2],
    ['WPA_WPA2_PSK', 2],
    ['[WPA-EAP-TKIP][ESS]', 2],
    // 3 — WPA2-PSK
    ['[WPA2-PSK][ESS]', 3],
    ['[WPA2-PSK-CCMP][ESS]', 3],
    ['[WPA2-PSK-CCMP][ESS][WPS]', 3],
    ['WPA2_PSK', 3],
    ['[RSN-PSK-CCMP][ESS]', 3],
    // 4 — WPA2-Enterprise ou transition WPA2/WPA3
    ['[WPA2-EAP-CCMP][ESS]', 4],
    ['[WPA2-EAP][ESS]', 4],
    ['[WPA2-PSK-CCMP][RSN-SAE-CCMP][ESS]', 4],
    ['[WPA2-PSK+SAE-CCMP][ESS]', 4],
    ['WPA2_WPA3_PSK', 4],
    // 5 — WPA3-SAE / OWE
    ['[WPA3-SAE][ESS]', 5],
    ['[RSN-SAE-CCMP][ESS]', 5],
    ['[RSN-SAE-CCMP][ESS][MFPR]', 5],
    ['[OWE]', 5],
    ['[RSN-OWE-CCMP][ESS]', 5],
    ['WPA3_PSK', 5],
    ['[WPA3-EAP-SUITE-B-192][ESS]', 5],
  ])('%s → %i', (authMode, level) => {
    expect(securityLevel(authMode)).toBe(level)
  })

  it.each([[''], ['  '], [null], [undefined], ['[UNKNOWN-THING]'], ['Misc;']])(
    '%s → inconnu (null)',
    (authMode) => {
      expect(securityLevel(authMode)).toBeNull()
    },
  )

  it('ignore la casse et les espaces', () => {
    expect(securityLevel('  [wpa2-psk-ccmp][ess] ')).toBe(3)
  })
})
