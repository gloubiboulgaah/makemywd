import {
  type Counted,
  DEFAULT_PALETTE,
  ENCRYPTION_LABELS,
  ENCRYPTIONS,
  type Encryption,
  encryptionColors,
  type Palette,
  type Timeline,
} from '@makemywd/shared'
import type { BarSeriesOption, LineSeriesOption, PieSeriesOption } from 'echarts/charts'
import type {
  DataZoomComponentOption,
  GridComponentOption,
  LegendComponentOption,
  MarkAreaComponentOption,
  ToolboxComponentOption,
  TooltipComponentOption,
} from 'echarts/components'
import type { ComposeOption } from 'echarts/core'
import { paletteChannelColor } from '../map/colorings.ts'

export type ChartOption = ComposeOption<
  | BarSeriesOption
  | LineSeriesOption
  | PieSeriesOption
  | GridComponentOption
  | TooltipComponentOption
  | LegendComponentOption
  | DataZoomComponentOption
  | MarkAreaComponentOption
  | ToolboxComponentOption
>

const nf = new Intl.NumberFormat('fr-FR')
const pct = (part: number, total: number) =>
  total ? `${(Math.round((part / total) * 1000) / 10).toLocaleString('fr-FR')} %` : '0 %'

/** Zoom par sélection de plage (toolbox masquée), molette, double-clic pour revenir (Chart.tsx). */
const zoomable = {
  toolbox: { show: false, feature: { dataZoom: { yAxisIndex: 'none' as const } } },
  // Sans filtrage : en zoomant sur une période sans scan, axes et cumul restent visibles.
  dataZoom: [
    {
      type: 'inside' as const,
      zoomOnMouseWheel: true,
      moveOnMouseMove: false,
      filterMode: 'none' as const,
    },
  ],
}

/** « AAAA-MM-JJ HH:MM » (heure locale des statistiques) → instant, lu dans le fuseau du navigateur. */
export const minuteMs = (m: string) => new Date(`${m.replace(' ', 'T')}:00`).getTime()

/** Moyenne glissante sur les n dernières minutes (minutes absentes = 0 ; n ≤ 1 : inchangée). */
export function movingAverageByMinute(
  times: readonly number[],
  values: readonly number[],
  n: number,
): number[] {
  const w = Math.max(1, Math.floor(n))
  if (w === 1) return [...values]
  let start = 0
  let sum = 0
  return values.map((v, i) => {
    sum += v
    const t = times[i] ?? 0
    while ((times[start] ?? t) <= t - w * 60_000) sum -= values[start++] ?? 0
    return Math.round((sum / w) * 100) / 100
  })
}

const pad = (n: number) => String(n).padStart(2, '0')
const fmtDay = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`
const fmtMinute = (m: string) => `${fmtDay(m.slice(0, 10))} ${m.slice(11)}`

/** Bandes de fond, une par jour avec au moins un nouveau réseau, légendées par le total du jour. */
function dayBands(t: Timeline, label: boolean, p: Palette): MarkAreaComponentOption {
  return {
    silent: true,
    label: { show: label, position: 'insideTop', color: p.stats.daily, fontSize: 11 },
    data: t.days.flatMap((day, i) => {
      const n = t.daily[i] ?? 0
      if (!n) return []
      const [y, m, d] = day.split('-').map(Number) as [number, number, number]
      const next = new Date(y, m - 1, d + 1)
      return [
        [
          {
            name: `${day.slice(8, 10)}/${day.slice(5, 7)} : ${nf.format(n)}`,
            xAxis: minuteMs(`${day} 00:00`),
            itemStyle: { color: p.stats.daily, opacity: i % 2 ? 0.06 : 0.11 },
          },
          {
            xAxis: minuteMs(
              `${next.getFullYear()}-${pad(next.getMonth() + 1)}-${pad(next.getDate())} 00:00`,
            ),
          },
        ],
      ]
    }),
  }
}

/** Axe du temps : jours au large, heures et minutes en zoomant. */
const timeAxis = {
  type: 'time' as const,
  axisLabel: {
    hideOverlap: true,
    formatter: {
      year: '{yyyy}',
      month: '{MM}/{yyyy}',
      day: '{dd}/{MM}',
      hour: '{HH}:{mm}',
      minute: '{HH}:{mm}',
      second: '{HH}:{mm}:{ss}',
    },
  },
}

type AxisParam = { dataIndex: number; seriesIndex: number; marker: string; seriesName: string }
const row = (marker: string, name: string, value: string) =>
  `<div style="display:flex;justify-content:space-between;gap:16px"><span>${marker}${name}</span><b>${value}</b></div>`

/**
 * « WiFi Networks Over Time » à la minute (SPEC §4.2) : nouveaux réseaux par minute (barres), total
 * cumulé (second axe), journées en bandes de fond légendées par leur total. Le survol donne la minute
 * exacte ; zoomer (sélection, molette) descend jusqu'à la minute.
 */
export function networksOverTime(
  t: Timeline,
  smooth: number,
  p: Palette = DEFAULT_PALETTE,
): ChartOption {
  const times = t.minutes.map(minuteMs)
  const bars = movingAverageByMinute(times, t.perMinute, smooth)
  const dayTotal = new Map(t.days.map((d, i) => [d, t.daily[i] ?? 0]))
  return {
    ...zoomable,
    grid: { left: 52, right: 60, top: 28, bottom: 24 },
    legend: { top: 0, right: 0, data: ['Nouveaux par minute', 'Total cumulé'] },
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'line' },
      formatter: (raw) => {
        const params = (Array.isArray(raw) ? raw : [raw]) as unknown as AxisParam[]
        const i = params[0]?.dataIndex ?? 0
        const m = t.minutes[i]
        if (!m) return ''
        const lines = params.map((p) =>
          row(
            p.marker,
            p.seriesName,
            nf.format(p.seriesIndex === 0 ? (bars[i] ?? 0) : (t.minuteTotal[i] ?? 0)),
          ),
        )
        const day = dayTotal.get(m.slice(0, 10)) ?? 0
        return `<div>${fmtMinute(m)}</div>${lines.join('')}${row('', 'Nouveaux ce jour', nf.format(day))}`
      },
    },
    xAxis: timeAxis,
    yAxis: [
      { type: 'value', minInterval: 1 },
      { type: 'value', minInterval: 1, splitLine: { show: false } },
    ],
    series: [
      {
        name: 'Nouveaux par minute',
        type: 'bar',
        data: times.map((x, i) => [x, bars[i] ?? 0]),
        itemStyle: { color: p.stats.daily },
        barMinWidth: 1,
        barMaxWidth: 6,
        markArea: dayBands(t, true, p),
      },
      {
        name: 'Total cumulé',
        type: 'line',
        yAxisIndex: 1,
        step: 'end',
        data: times.map((x, i) => [x, t.minuteTotal[i] ?? 0]),
        showSymbol: false,
        lineStyle: { width: 2, color: p.stats.total },
        itemStyle: { color: p.stats.total },
      },
    ],
  }
}

/**
 * « WiFi Encryption Over Time » à la minute : parts (%) du total cumulé, en aires empilées, du plus
 * fragile (en bas) au plus sûr ; mêmes niveaux et couleurs que la carte (ADR-039).
 */
export function encryptionOverTime(
  t: Timeline,
  _smooth = 1,
  p: Palette = DEFAULT_PALETTE,
): ChartOption {
  const order: Encryption[] = ['open', 'wep', 'wpa', 'unknown', 'wpa2-psk', 'wpa2-ent', 'wpa3']
  const colors = encryptionColors(p.security, p.unknown)
  const times = t.minutes.map(minuteMs)
  return {
    ...zoomable,
    grid: { left: 44, right: 16, top: 28, bottom: 24 },
    legend: { top: 0, right: 0, data: ENCRYPTIONS.map((e) => ENCRYPTION_LABELS[e]) },
    tooltip: {
      trigger: 'axis',
      formatter: (raw) => {
        const params = (Array.isArray(raw) ? raw : [raw]) as unknown as AxisParam[]
        const i = params[0]?.dataIndex ?? 0
        const m = t.minutes[i]
        if (!m) return ''
        const lines = [...params]
          .reverse()
          .map((p) =>
            row(
              p.marker,
              p.seriesName,
              `${(t.minuteEncryption[order[p.seriesIndex] as Encryption][i] ?? 0).toLocaleString('fr-FR')} %`,
            ),
          )
        return `<div>${fmtMinute(m)} · ${nf.format(t.minuteTotal[i] ?? 0)} réseaux</div>${lines.join('')}`
      },
    },
    xAxis: timeAxis,
    yAxis: { type: 'value', max: 100, axisLabel: { formatter: '{value} %' } },
    series: order.map((e, k) => ({
      name: ENCRYPTION_LABELS[e],
      type: 'line',
      stack: 'enc',
      step: 'end',
      data: times.map((x, i) => [x, t.minuteEncryption[e][i] ?? 0]),
      showSymbol: false,
      lineStyle: { width: 1.5, color: colors[e] },
      itemStyle: { color: colors[e] },
      areaStyle: { color: colors[e], opacity: 0.28 },
      ...(k === 0 ? { markArea: dayBands(t, false, p) } : {}),
    })),
  }
}

/** Anneau (chiffrement, type d'adresse…) : 2 px de fond entre les parts, légende à côté (HTML). */
export function donut(
  items: { name: string; value: number; color: string }[],
  surface: string,
): ChartOption {
  const total = items.reduce((s, i) => s + i.value, 0)
  return {
    tooltip: {
      trigger: 'item',
      formatter: (p) => {
        const d = Array.isArray(p) ? p[0] : p
        return `${d?.name} : ${nf.format(Number(d?.value))} (${pct(Number(d?.value), total)})`
      },
    },
    series: [
      {
        type: 'pie',
        radius: ['56%', '86%'],
        avoidLabelOverlap: true,
        label: { show: false },
        itemStyle: { borderWidth: 2, borderColor: surface },
        data: items.map((i) => ({ name: i.name, value: i.value, itemStyle: { color: i.color } })),
      },
    ],
  }
}

const channelLabel = (code: number) => (code > 1000 ? `${code - 1000}` : `${code}`)
const band = (code: number): (typeof BANDS)[number] =>
  code > 1000 ? '6 GHz' : code > 14 ? '5 GHz' : '2,4 GHz'

/** Réseaux Wi-Fi par canal, une couleur par bande (mêmes couleurs que la carte). */
export function channelBars(channels: Counted[], p: Palette = DEFAULT_PALETTE): ChartOption {
  const codes = channels.map((c) => Number(c.key))
  return {
    grid: { left: 48, right: 8, top: 12, bottom: 40 },
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      formatter: (p) => {
        const d = Array.isArray(p) ? p[0] : p
        const code = codes[d?.dataIndex ?? 0] ?? 0
        return `Canal ${channelLabel(code)} (${band(code)}) : ${nf.format(Number(d?.value))}`
      },
    },
    xAxis: {
      type: 'category',
      data: codes.map(channelLabel),
      axisLabel: { interval: 0, rotate: codes.length > 30 ? 90 : 0 },
    },
    yAxis: { type: 'value', minInterval: 1 },
    series: [
      {
        type: 'bar',
        barMaxWidth: 14,
        data: channels.map((c) => ({
          value: c.n,
          itemStyle: { color: paletteChannelColor(p, Number(c.key)) },
        })),
      },
    ],
  }
}

/** Le bit 0x02 du premier octet marque une adresse administrée localement (souvent aléatoire). */
export const isLocalOctet = (hex: string) => (Number.parseInt(hex, 16) & 2) !== 0

/** Premier octet des adresses MAC Wi-Fi, universel ou local. */
export function octetBars(octets: Counted[], p: Palette = DEFAULT_PALETTE): ChartOption {
  const kind = (k: string) => (isLocalOctet(k) ? 'local' : 'universal')
  return {
    grid: { left: 48, right: 8, top: 28, bottom: 28 },
    legend: { top: 0, right: 0, data: ['Universelle', 'Locale (aléatoire)'] },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
    xAxis: { type: 'category', data: octets.map((o) => o.key) },
    yAxis: { type: 'value', minInterval: 1 },
    series: (['universal', 'local'] as const).map((k) => ({
      name: k === 'universal' ? 'Universelle' : 'Locale (aléatoire)',
      type: 'bar',
      stack: 'kind',
      barMaxWidth: 10,
      itemStyle: { color: k === 'universal' ? p.stats.macUniversal : p.stats.macLocal },
      data: octets.map((o) => (kind(o.key) === k ? o.n : 0)),
    })),
  }
}

/** Barres verticales simples (une série), ex. signal BLE ou nouveaux appareils par jour. */
export function simpleBars(
  items: { label: string; n: number }[],
  color: string,
  name: string,
): ChartOption {
  return {
    grid: { left: 48, right: 8, top: 12, bottom: 28 },
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      formatter: (raw) => {
        const d = Array.isArray(raw) ? raw[0] : raw
        return `${d?.name} : ${nf.format(Number(d?.value))} ${name}`
      },
    },
    xAxis: { type: 'category', data: items.map((i) => i.label) },
    yAxis: { type: 'value', minInterval: 1 },
    series: [{ type: 'bar', barMaxWidth: 18, itemStyle: { color }, data: items.map((i) => i.n) }],
  }
}

export const BANDS = ['2,4 GHz', '5 GHz', '6 GHz'] as const
/** Regroupe les réseaux par bande à partir des codes de canal (6 GHz = 1000 + canal). */
export function bandsOf(channels: Counted[]): Record<(typeof BANDS)[number], number> {
  const out = { '2,4 GHz': 0, '5 GHz': 0, '6 GHz': 0 }
  for (const c of channels) out[band(Number(c.key))] += c.n
  return out
}
/** Les n premiers, puis le reste regroupé en « Autres ». */
export function topWithOther(items: Counted[], n: number): Counted[] {
  const head = items.slice(0, n)
  const rest = items.slice(n).reduce((s, i) => s + i.n, 0)
  return rest > 0 ? [...head, { key: 'Autres', n: rest }] : head
}
