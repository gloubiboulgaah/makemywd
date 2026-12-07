import { describe, expect, it } from 'vitest'
import { isLocalOctet, movingAverage, networksOverTime } from './charts.ts'

describe('movingAverage', () => {
  it('n = 1 : série inchangée', () => {
    expect(movingAverage([1, 2, 3], 1)).toEqual([1, 2, 3])
  })
  it('moyenne glissante sur les n derniers jours, fenêtre partielle au début', () => {
    expect(movingAverage([3, 0, 6, 3, 0], 3)).toEqual([3, 1.5, 3, 3, 3])
  })
})

describe('isLocalOctet', () => {
  it('bit 0x02 du premier octet', () => {
    expect(isLocalOctet('00')).toBe(false)
    expect(isLocalOctet('DA')).toBe(true)
    expect(isLocalOctet('0C')).toBe(false)
    expect(isLocalOctet('02')).toBe(true)
  })
})

describe('networksOverTime', () => {
  it('barres lissées sur le premier axe, cumul brut sur le second', () => {
    const o = networksOverTime(
      {
        days: ['2026-01-01', '2026-01-02'],
        daily: [2, 0],
        total: [2, 2],
        encryption: { wpa3: [], wpa2: [], wpa: [], wep: [], unknown: [], none: [] },
      },
      2,
    )
    const series = o.series as { data: number[]; yAxisIndex?: number }[]
    expect(series[0]?.data).toEqual([2, 1])
    expect(series[1]).toMatchObject({ data: [2, 2], yAxisIndex: 1 })
  })
})
