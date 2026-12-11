import { DEFAULT_PALETTE, type Palette, type PaletteOverride } from '@makemywd/shared'
import { queryOptions, useQuery } from '@tanstack/react-query'
import { api } from '../api.ts'

// Palette réglable (ADR-041) : chargée une fois, remplacée après un enregistrement.
export const paletteQuery = queryOptions({
  queryKey: ['settings', 'palette'],
  queryFn: () => api<Palette>('/api/settings/palette'),
  staleTime: Number.POSITIVE_INFINITY,
})

/** Palette effective ; valeurs par défaut tant qu'elle n'est pas chargée. */
export function usePalette(): Palette {
  return useQuery(paletteQuery).data ?? DEFAULT_PALETTE
}

export const savePalette = (override: PaletteOverride) =>
  api<Palette>('/api/settings/palette', { method: 'PUT', body: JSON.stringify(override) })
