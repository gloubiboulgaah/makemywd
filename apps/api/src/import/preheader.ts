import type { DeviceInfo } from '@makemywd/shared'

const KEYS = ['appRelease', 'model', 'release', 'device', 'board', 'brand'] as const

/**
 * Ligne 1 des CSV WiGLE : `WigleWifi-1.6,clé=valeur,…`. Ce ne sont pas des colonnes mais
 * les métadonnées de l'appareil source. Renvoie null si la ligne n'est pas un pré-en-tête.
 */
export function parsePreheader(fields: readonly string[]): DeviceInfo | null {
  const format = fields[0]?.trim()
  if (!format || !/^WigleWifi-/i.test(format)) return null
  const info: DeviceInfo = { format }
  for (const field of fields.slice(1)) {
    const eq = field.indexOf('=')
    if (eq <= 0) continue
    const key = field.slice(0, eq).trim()
    const value = field.slice(eq + 1).trim()
    if ((KEYS as readonly string[]).includes(key) && value)
      info[key as (typeof KEYS)[number]] = value
  }
  return info
}
