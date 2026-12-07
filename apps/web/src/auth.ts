import type { Me } from '@makemywd/shared'
import { queryOptions } from '@tanstack/react-query'
import { api } from './api.ts'

export const meQuery = queryOptions({
  queryKey: ['me'],
  queryFn: () => api<Me>('/api/auth/me'),
  staleTime: 60_000,
})
