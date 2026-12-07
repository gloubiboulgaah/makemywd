/**
 * Échelle de fragilité de la sécurité d'un réseau Wi-Fi — module unique (ADR-010).
 * Utilisé à l'import (valeur stockée), donc par la carte, les filtres et les stats.
 *
 *   0 ouvert · 1 WEP · 2 WPA / TKIP · 3 WPA2-PSK · 4 WPA2-Enterprise ou transition WPA2/WPA3
 *   5 WPA3-SAE / OWE / WPA3-Enterprise · null = inconnu
 *
 * Règle : le maillon le plus faible annoncé l'emporte (un mode mixte WPA/WPA2 vaut WPA).
 */
export type SecurityLevel = 0 | 1 | 2 | 3 | 4 | 5

export const SECURITY_LEVELS: readonly { level: SecurityLevel; key: string; label: string }[] = [
  { level: 0, key: 'open', label: 'Ouvert' },
  { level: 1, key: 'wep', label: 'WEP' },
  { level: 2, key: 'wpa', label: 'WPA / TKIP' },
  { level: 3, key: 'wpa2-psk', label: 'WPA2-PSK' },
  { level: 4, key: 'wpa2-ent', label: 'WPA2-Enterprise / transition WPA3' },
  { level: 5, key: 'wpa3', label: 'WPA3-SAE / OWE' },
]

export function securityLevel(authMode: string | null | undefined): SecurityLevel | null {
  if (authMode == null) return null
  const s = authMode.trim().toUpperCase().replace(/_/g, '-')
  if (s === '') return null

  if (/WEP/.test(s)) return 1
  if (/TKIP/.test(s) || /(^|\[)WPA-/.test(s)) return 2
  if (/OWE/.test(s) || /SUITE-B|WPA3-EAP/.test(s)) return 5
  if (/SAE|WPA3/.test(s)) return /WPA2|PSK\+SAE|SAE\+PSK/.test(s) ? 4 : 5
  if (/EAP/.test(s)) return 4
  if (/WPA2|RSN-PSK|PSK/.test(s)) return 3
  if (/ESS|IBSS|OPEN/.test(s)) return 0
  return null
}
