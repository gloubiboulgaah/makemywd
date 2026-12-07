import {
  type Counted,
  channelColor,
  ENCRYPTION_COLORS,
  ENCRYPTION_LABELS,
  ENCRYPTIONS,
  type Encryption,
  MAC_KIND_COLORS,
  STATS_DAILY_COLOR,
  STATS_TOTAL_COLOR,
  type Timeline,
} from '@makemywd/shared'
import type { BarSeriesOption, LineSeriesOption, PieSeriesOption } from 'echarts/charts'
import type {
  DataZoomComponentOption,
  GridComponentOption,
  LegendComponentOption,
  ToolboxComponentOption,
  TooltipComponentOption,
} from 'echarts/components'
import type { ComposeOption } from 'echarts/core'

export type ChartOption = ComposeOption<
  | BarSeriesOption
  | LineSeriesOption
  | PieSeriesOption
  | GridComponentOption
  | TooltipComponentOption
  | LegendComponentOption
  | DataZoomComponentOption
  | ToolboxComponentOption
>

/** Moyenne glissante sur les n derniers jours (n ≤ 1 : série inchangée). */
export function movingAverage(values: readonly number[], n: number): number[] {
  const w = Math.max(1, Math.floor(n))
  if (w === 1) return [...values]
  let sum = 0
  return values.map((v, i) => {
    sum += v
    if (i >= w) sum -= values[i - w] ?? 0
    return Math.round((sum / Math.min(i + 1, w)) * 100) / 100
  })
}

const nf = new Intl.NumberFormat('fr-FR')
const pct = (part: number, total: number) =>
  total ? `${(Math.round((part / total) * 1000) / 10).toLocaleString('fr-FR')} %` : '0 %'

/** Zoom par sélection de plage (toolbox masquée), molette, double-clic pour revenir (Chart.tsx). */
const zoomable = {
  toolbox: { show: false, feature: { dataZoom: { yAxisIndex: 'none' as const } } },
  dataZoom: [{ type: 'inside' as const, zoomOnMouseWheel: true, moveOnMouseMove: false }],
}

/** « WiFi Networks Over Time » : barres quotidiennes, total cumulé sur un second axe (SPEC §4.2). */
export function networksOverTime(t: Timeline, smooth: number): ChartOption {
  return {
    ...zoomable,
    grid: { left: 52, right: 60, top: 28, bottom: 24 },
    legend: { top: 0, right: 0, data: ['Nouveaux par jour', 'Total cumulé'] },
    tooltip: { trigger: 'axis', axisPointer: { type: 'line' } },
    xAxis: { type: 'category', data: t.days, boundaryGap: true },
    yAxis: [
      { type: 'value', minInterval: 1 },
      { type: 'value', minInterval: 1, splitLine: { show: false } },
    ],
    series: [
      {
        name: 'Nouveaux par jour',
        type: 'bar',
        data: movingAverage(t.daily, smooth),
        itemStyle: { color: STATS_DAILY_COLOR },
        barMaxWidth: 6,
      },
      {
        name: 'Total cumulé',
        type: 'line',
        yAxisIndex: 1,
        data: t.total,
        showSymbol: false,
        lineStyle: { width: 2, color: STATS_TOTAL_COLOR },
        itemStyle: { color: STATS_TOTAL_COLOR },
      },
    ],
  }
}

/** « WiFi Encryption Over Time » : parts (%) du total cumulé, en aires empilées. */
export function encryptionOverTime(t: Timeline, smooth: number): ChartOption {
  const order: Encryption[] = ['none', 'wep', 'wpa', 'unknown', 'wpa2', 'wpa3']
  return {
    ...zoomable,
    grid: { left: 44, right: 16, top: 28, bottom: 24 },
    legend: { top: 0, right: 0, data: ENCRYPTIONS.map((e) => ENCRYPTION_LABELS[e]) },
    tooltip: {
      trigger: 'axis',
      valueFormatter: (v) => `${Number(v).toLocaleString('fr-FR')} %`,
    },
    xAxis: { type: 'category', data: t.days, boundaryGap: false },
    yAxis: { type: 'value', max: 100, axisLabel: { formatter: '{value} %' } },
    series: order.map((e) => ({
      name: ENCRYPTION_LABELS[e],
      type: 'line',
      stack: 'enc',
      data: movingAverage(t.encryption[e], smooth),
      showSymbol: false,
      lineStyle: { width: 1.5, color: ENCRYPTION_COLORS[e] },
      itemStyle: { color: ENCRYPTION_COLORS[e] },
      areaStyle: { color: ENCRYPTION_COLORS[e], opacity: 0.28 },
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
export function channelBars(channels: Counted[]): ChartOption {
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
          itemStyle: { color: channelColor(Number(c.key)) },
        })),
      },
    ],
  }
}

/** Le bit 0x02 du premier octet marque une adresse administrée localement (souvent aléatoire). */
export const isLocalOctet = (hex: string) => (Number.parseInt(hex, 16) & 2) !== 0

/** Premier octet des adresses MAC Wi-Fi, universel ou local. */
export function octetBars(octets: Counted[]): ChartOption {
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
      itemStyle: { color: MAC_KIND_COLORS[k] },
      data: octets.map((o) => (kind(o.key) === k ? o.n : 0)),
    })),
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
