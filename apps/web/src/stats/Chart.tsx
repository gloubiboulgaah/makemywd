import { BarChart, LineChart, PieChart } from 'echarts/charts'
import {
  DataZoomComponent,
  GridComponent,
  LegendComponent,
  MarkAreaComponent,
  ToolboxComponent,
  TooltipComponent,
} from 'echarts/components'
import * as echarts from 'echarts/core'
import { CanvasRenderer } from 'echarts/renderers'
import { useEffect, useRef } from 'react'
import type { ChartOption } from './charts.ts'

echarts.use([
  BarChart,
  LineChart,
  PieChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  DataZoomComponent,
  ToolboxComponent,
  MarkAreaComponent,
  CanvasRenderer,
])

/** Habillage des graphiques depuis les tokens du thème (theme.css), jamais en dur. */
export function themeColors() {
  const css = getComputedStyle(document.documentElement)
  const v = (name: string) => css.getPropertyValue(name).trim()
  return {
    panel: v('--color-panel'),
    raise: v('--color-raise'),
    line: v('--color-line'),
    lineStrong: v('--color-line-strong'),
    fg: v('--color-fg'),
    dim: v('--color-fg-dim'),
    faint: v('--color-fg-faint'),
    mono: v('--font-mono'),
    sans: v('--font-sans'),
  }
}

const nf = new Intl.NumberFormat('fr-FR')
let themed = false

/** Thème ECharts « makemywd » (clés de thème : axes, légende, infobulle), lu une fois. */
function registerTheme() {
  if (themed) return
  themed = true
  const t = themeColors()
  const axis = {
    axisLine: { lineStyle: { color: t.lineStrong } },
    axisTick: { lineStyle: { color: t.lineStrong } },
    axisLabel: { color: t.dim, fontFamily: t.mono, fontSize: 11 },
    splitLine: { lineStyle: { color: t.line } },
  }
  echarts.registerTheme('makemywd', {
    backgroundColor: 'transparent',
    textStyle: { fontFamily: t.sans, color: t.dim },
    legend: {
      textStyle: { color: t.dim, fontSize: 11 },
      itemWidth: 12,
      itemHeight: 8,
      itemGap: 10,
    },
    tooltip: {
      backgroundColor: t.panel,
      borderColor: t.lineStrong,
      borderWidth: 1,
      borderRadius: 0,
      padding: [4, 8],
      textStyle: { color: t.fg, fontFamily: t.mono, fontSize: 11 },
      axisPointer: {
        lineStyle: { color: t.faint },
        shadowStyle: { color: 'rgba(255,255,255,0.04)' },
      },
    },
    categoryAxis: axis,
    valueAxis: {
      ...axis,
      axisLabel: { ...axis.axisLabel, formatter: (v: number) => nf.format(v) },
    },
  })
}

type Props = { option: ChartOption; label: string; className?: string }

/** Graphique ECharts (canvas) avec un libellé accessible ; le tableau de données est à côté. */
export function Chart({ option, label, className = 'h-64' }: Props) {
  const el = useRef<HTMLDivElement>(null)
  const chart = useRef<echarts.ECharts | null>(null)

  useEffect(() => {
    if (!el.current) return
    registerTheme()
    const c = echarts.init(el.current, 'makemywd', { renderer: 'canvas' })
    chart.current = c
    const ro = new ResizeObserver(() => c.resize())
    ro.observe(el.current)
    // Double-clic : retour à la plage complète.
    c.getZr().on('dblclick', () => c.dispatchAction({ type: 'dataZoom', start: 0, end: 100 }))
    return () => {
      ro.disconnect()
      c.dispose()
      chart.current = null
    }
  }, [])

  useEffect(() => {
    const c = chart.current
    if (!c) return
    c.setOption({ animation: false, ...option }, { notMerge: true })
    // Sélection d'une plage à la souris = zoom (outil dataZoom de la toolbox, toujours actif).
    if (option.toolbox)
      c.dispatchAction({
        type: 'takeGlobalCursor',
        key: 'dataZoomSelect',
        dataZoomSelectActive: true,
      })
  }, [option])

  return <div ref={el} role="img" aria-label={label} className={className} />
}
