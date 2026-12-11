import type { Palette, Timeline } from '@makemywd/shared'
import { useQuery } from '@tanstack/react-query'
import { useId, useMemo, useState } from 'react'
import { fmtInt } from '../format.ts'
import { usePalette } from '../settings/palette.ts'
import type { StatsQuery } from './api.ts'
import { Chart, themeColors } from './Chart.tsx'
import { type ChartOption, donut } from './charts.ts'

// Briques communes à /stats et à l’accueil.

/** Charge une requête et affiche son état ; rend `children` avec les données. */
export function Loaded<T>({
  query,
  children,
}: {
  query: StatsQuery<T>
  children: (data: T) => React.ReactNode
}) {
  const q = useQuery(query)
  if (q.isPending) return <p className="p-4 text-sm text-fg-dim">Chargement…</p>
  if (q.isError) return <p className="p-4 text-sm text-danger">{q.error.message}</p>
  return <>{children(q.data)}</>
}

export function Panel({
  title,
  children,
  className = '',
  aside,
}: {
  title: string
  children: React.ReactNode
  className?: string
  aside?: React.ReactNode
}) {
  return (
    <section className={`flex min-w-0 flex-col border border-line bg-panel ${className}`}>
      <header className="flex min-h-9 items-center justify-between gap-2 border-b border-line px-3">
        <h2 className="text-sm font-medium">{title}</h2>
        {aside}
      </header>
      <div className="min-w-0 p-3">{children}</div>
    </section>
  )
}

export const pctOf = (n: number, total: number) =>
  total ? `${(Math.round((n / total) * 1000) / 10).toLocaleString('fr-FR')} %` : '–'

/** Classement en barres horizontales (HTML : lisible, accessible, sans canvas). */
export function BarList({
  items,
  empty = 'Aucune donnée.',
  total,
}: {
  items: { key: string; label: string; n: number }[]
  empty?: string
  total?: number
}) {
  const palette = usePalette()
  if (items.length === 0) return <p className="text-sm text-fg-dim">{empty}</p>
  const max = Math.max(...items.map((i) => i.n))
  return (
    <table className="w-full text-sm">
      <tbody>
        {items.map((i) => (
          <tr key={i.key} className="border-b border-line last:border-0">
            <td className="max-w-0 truncate py-1 pr-2" title={i.label}>
              {i.label}
            </td>
            <td className="w-2/5 py-1">
              <span
                aria-hidden
                className="block h-2"
                style={{ width: `${(i.n / max) * 100}%`, background: palette.stats.bar }}
              />
            </td>
            <td className="num w-16 py-1 pl-2 text-right">{fmtInt(i.n)}</td>
            {total !== undefined && (
              <td className="num w-16 py-1 pl-2 text-right text-fg-dim">{pctOf(i.n, total)}</td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** Légende d'anneau : pastille, libellé, nombre, part. */
export function DonutLegend({
  items,
}: {
  items: { name: string; value: number; color: string }[]
}) {
  const total = items.reduce((s, i) => s + i.value, 0)
  return (
    <table className="text-sm">
      <tbody>
        {items.map((i) => (
          <tr key={i.name}>
            <td className="py-0.5 pr-2">
              <span className="flex items-center gap-1.5">
                <span aria-hidden className="size-2.5 shrink-0" style={{ background: i.color }} />
                <span className="max-w-36 truncate" title={i.name}>
                  {i.name}
                </span>
              </span>
            </td>
            <td className="num py-0.5 pr-2 text-right">{fmtInt(i.value)}</td>
            <td className="num py-0.5 text-right text-fg-dim">{pctOf(i.value, total)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function DonutPanel({
  title,
  items,
}: {
  title: string
  items: { name: string; value: number; color: string }[]
}) {
  const option = useMemo(() => donut(items, themeColors().panel), [items])
  return (
    <Panel title={title}>
      <div className="flex flex-wrap items-center gap-4">
        <DonutLegend items={items} />
        <Chart option={option} label={title} className="size-44 shrink-0" />
      </div>
    </Panel>
  )
}

/** Graphique temporel avec champ de lissage dans le coin, comme WiGLE. */
export function TimePanel({
  title,
  timeline,
  build,
  smoothing = true,
}: {
  title: string
  timeline: Timeline
  build: (t: Timeline, smooth: number, p: Palette) => ChartOption
  /** Lissage des nouveaux réseaux par minute (moyenne glissante sur N minutes). */
  smoothing?: boolean
}) {
  const [smooth, setSmooth] = useState(1)
  const id = useId()
  const palette = usePalette()
  const option = useMemo(() => build(timeline, smooth, palette), [build, timeline, smooth, palette])
  return (
    <Panel
      title={title}
      aside={
        smoothing && (
          <label htmlFor={id} className="flex items-center gap-1.5 text-xs text-fg-dim">
            Lissage (minutes)
            <input
              id={id}
              type="number"
              min={1}
              max={240}
              value={smooth}
              onChange={(e) => setSmooth(Math.min(240, Math.max(1, Number(e.target.value) || 1)))}
              className="field num h-7 w-14 px-1.5"
            />
          </label>
        )
      }
    >
      {timeline.days.length === 0 ? (
        <p className="text-sm text-fg-dim">Aucun réseau Wi-Fi pour l’instant.</p>
      ) : (
        <Chart option={option} label={title} className="h-64" />
      )}
    </Panel>
  )
}
