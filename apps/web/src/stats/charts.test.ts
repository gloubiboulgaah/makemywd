import { describe, expect, it } from 'vitest'
import {
  bandsOf,
  isLocalOctet,
  minuteMs,
  movingAverageByMinute,
  networksOverTime,
  topWithOther,
} from './charts.ts'

describe('isLocalOctet', () => {
  it('bit 0x02 du premier octet', () => {
    expect(isLocalOctet('00')).toBe(false)
    expect(isLocalOctet('DA')).toBe(true)
    expect(isLocalOctet('0C')).toBe(false)
    expect(isLocalOctet('02')).toBe(true)
  })
})

describe('networksOverTime', () => {
  const t = {
    days: ['2026-01-01', '2026-01-02'],
    daily: [3, 0],
    total: [3, 3],
    encryption: {
      wpa3: [],
      'wpa2-ent': [],
      'wpa2-psk': [],
      wpa: [],
      wep: [],
      open: [],
      unknown: [],
    },
    minutes: ['2026-01-01 10:00', '2026-01-01 10:02'],
    perMinute: [2, 1],
    minuteTotal: [2, 3],
    minuteEncryption: {
      wpa3: [],
      'wpa2-ent': [],
      'wpa2-psk': [],
      wpa: [],
      wep: [],
      open: [],
      unknown: [],
    },
  }

  it('barres à la minute lissées, cumul en escalier sur le second axe, une bande par jour actif', () => {
    const o = networksOverTime(t, 3)
    const series = o.series as {
      data: [number, number][]
      yAxisIndex?: number
      markArea?: { data: unknown[] }
    }[]
    const t0 = minuteMs('2026-01-01 10:00')
    expect(series[0]?.data).toEqual([
      [t0, 0.67],
      [t0 + 120_000, 1],
    ])
    expect(series[1]).toMatchObject({ yAxisIndex: 1, step: 'end' })
    expect(series[1]?.data.map((d) => d[1])).toEqual([2, 3])
    expect(series[0]?.markArea?.data).toHaveLength(1)
  })

  it('moyenne glissante par minute : minutes absentes comptées à zéro', () => {
    const m = [0, 60_000, 300_000]
    expect(movingAverageByMinute(m, [4, 2, 6], 1)).toEqual([4, 2, 6])
    expect(movingAverageByMinute(m, [4, 2, 6], 2)).toEqual([2, 3, 3])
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
