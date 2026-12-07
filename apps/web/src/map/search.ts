import { type MapState, mapStateSchema } from '@makemywd/shared'

/** Paramètres d'URL tolérants : une clé invalide est ignorée, pas la page entière. */
// Séparé de la page : le routeur l'importe sans charger MapLibre (page chargée à la demande).
export function validateMapSearch(raw: Record<string, unknown>): MapState {
  const out: Record<string, unknown> = {}
  for (const [k, schema] of Object.entries(mapStateSchema.shape)) {
    if (raw[k] === undefined) continue
    const r = schema.safeParse(raw[k])
    if (r.success && r.data !== undefined) out[k] = r.data
  }
  return out as MapState
}
