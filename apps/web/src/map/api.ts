import type {
  GeocodeResult,
  MapFilter,
  MapMeta,
  MapState,
  NetworkDetail,
  NetworkList,
} from '@makemywd/shared'
import { queryOptions } from '@tanstack/react-query'
import { api } from '../api.ts'

export const mapMetaQuery = queryOptions({
  queryKey: ['map', 'meta'],
  queryFn: () => api<MapMeta>('/api/map/meta'),
  // Nouvelle version des données après un import : les tuiles changent d'URL.
  refetchOnWindowFocus: true,
  staleTime: 15_000,
})

export const networkQuery = (bssid: string) =>
  queryOptions({
    queryKey: ['network', bssid],
    queryFn: () => api<NetworkDetail>(`/api/networks/${encodeURIComponent(bssid)}`),
  })

export const cellQuery = (cell: string, filter: MapFilter, offset: number) =>
  queryOptions({
    queryKey: ['cell', cell, filter, offset],
    queryFn: () => {
      const { v: _v, ...f } = filter
      const qs = new URLSearchParams({ ...f, cell, offset: String(offset), limit: '50' })
      return api<NetworkList>(`/api/networks?${qs}`)
    },
    placeholderData: (prev) => prev,
  })

export const geocode = (q: string) =>
  api<GeocodeResult[]>(`/api/map/geocode?q=${encodeURIComponent(q)}`)

export const saveDefaults = (state: MapState) =>
  api<MapState>('/api/map/defaults', { method: 'PUT', body: JSON.stringify(state) })
