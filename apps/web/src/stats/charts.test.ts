import { describe, expect, it } from 'vitest'
import { bandsOf, isLocalOctet, movingAverage, networksOverTime, topWithOther } from './charts.ts'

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

describe('bandsOf / topWithOther', () => {
  it('2,4 / 5 / 6 GHz selon le code de canal', () => {
    expect(
      bandsOf([
        { key: '6', n: 3 },
        { key: '36', n: 2 },
        { key: '1005', n: 1 },
      ]),
    ).toEqual({ '2,4 GHz': 3, '5 GHz': 2, '6 GHz': 1 })
  })
  it('regroupe la queue en « Autres »', () => {
    const items = [5, 4, 3, 2].map((n, i) => ({ key: `v${i}`, n }))
    expect(topWithOther(items, 2)).toEqual([...items.slice(0, 2), { key: 'Autres', n: 5 }])
    expect(topWithOther(items, 4)).toEqual(items)
  })
})
