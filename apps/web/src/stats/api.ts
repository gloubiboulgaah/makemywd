import type {
  BleStats,
  ClassStats,
  DeviceStats,
  GeneralStats,
  GeoStats,
  ProcessingStats,
  RadioStats,
  SsidStats,
  Timeline,
} from '@makemywd/shared'
import { queryOptions } from '@tanstack/react-query'
import { api } from '../api.ts'

const q = <T>(path: string) =>
  queryOptions({ queryKey: ['stats', path], queryFn: () => api<T>(`/api/stats/${path}`) })

export type StatsQuery<T> = ReturnType<typeof q<T>>

export const generalQuery = q<GeneralStats>('general')
export const timelineQuery = q<Timeline>('timeline')
export const ssidQuery = q<SsidStats>('ssids')
export const radioQuery = q<RadioStats>('radio')
export const geoQuery = q<GeoStats>('geo')
export const deviceQuery = q<DeviceStats>('devices')
export const processingQuery = q<ProcessingStats>('processing')
export const classQuery = q<ClassStats>('classes')
export const bleQuery = q<BleStats>('ble')
