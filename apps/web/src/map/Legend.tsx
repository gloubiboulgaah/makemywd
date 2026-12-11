import {
  CHANNEL_BANDS,
  COLORING_INFO,
  type Coloring,
  paletteRamp,
  ROBUSTNESS_LABELS,
  SEQUENTIAL,
} from '@makemywd/shared'
import { usePalette } from '../settings/palette.ts'
import { Ramp } from './ColoringSelect.tsx'
import { cellLevel, groundCellSize, groundSlotSize, SQUARES_ZOOM } from './geo.ts'

type Props = {
  coloring: Coloring
  zoom: number
  lat: number
  cursor: { lat: number; lon: number } | null
  individualZoom: number
}

function Key({ color, children }: { color: string; children: React.ReactNode }) {
  return (
    <li className="flex items-center gap-1.5">
      <span aria-hidden className="size-2.5 shrink-0" style={{ background: color }} />
      {children}
    </li>
  )
}

function Scale({ coloring }: { coloring: Coloring }) {
  const p = usePalette()
  if (coloring === 'security') {
    return (
      <ul className="grid grid-cols-2 gap-x-3 gap-y-0.5">
        {ROBUSTNESS_LABELS.map((l, i) => (
          <Key key={l} color={p.security[i] ?? p.unknown}>
            {l}
          </Key>
        ))}
        <Key color={p.unknown}>Inconnue</Key>
      </ul>
    )
  }
  if (coloring === 'channel') {
    return (
      <ul className="flex flex-col gap-0.5">
        {CHANNEL_BANDS.map((b, i) => (
          <li key={b.label} className="flex items-center gap-2">
            <Ramp colors={p.channel[i] ?? []} className="h-2.5 w-16" />
            {b.label}
          </li>
        ))}
        <Key color={p.unknown}>Sans canal (BLE, cellule)</Key>
      </ul>
    )
  }
  const seq = SEQUENTIAL[coloring]
  if (!seq) return null
  return (
    <div className="flex flex-col gap-0.5">
      <Ramp colors={paletteRamp(p, coloring)} className="h-2.5 w-full" />
      <div className="num flex justify-between text-fg-dim">
        <span>{seq.ends[0]}</span>
        <span>{seq.ends[1]}</span>
      </div>
    </div>
  )
}

/** Légende de la coloration + ligne d'état (zoom, taille réelle des cellules, curseur). */
export function Legend({ coloring, zoom, lat, cursor, individualZoom }: Props) {
  const individual = zoom >= individualZoom
  const squares = zoom >= SQUARES_ZOOM
  const size = squares
    ? groundSlotSize(Math.floor(zoom), lat)
    : groundCellSize(cellLevel(zoom), lat)
  return (
    <section
      aria-label="Légende"
      className="pointer-events-auto w-64 border border-line-strong bg-panel/95 text-xs"
    >
      <div className="flex flex-col gap-2 px-2.5 py-2">
        <h2 className="text-sm">
          {COLORING_INFO[coloring].description}
          {coloring === 'security' && <span className="text-fg-dim"> (moyenne par carré)</span>}
        </h2>
        <Scale coloring={coloring} />
      </div>
      <dl className="num grid grid-cols-[auto_1fr] gap-x-2 border-t border-line px-2.5 py-1.5 text-fg-dim">
        <dt>zoom</dt>
        <dd className="text-fg">{zoom.toFixed(1)}</dd>
        <dt>carré</dt>
        <dd className="text-fg">
          {size >= 1000
            ? `${(size / 1000).toFixed(1)} km`
            : size >= 10
              ? `${Math.round(size)} m`
              : `${size.toFixed(1)} m`}
          {squares && <span className="text-fg-dim"> · un réseau par carré</span>}
        </dd>
        <dt>curseur</dt>
        <dd className="text-fg">
          {cursor ? `${cursor.lat.toFixed(5)}, ${cursor.lon.toFixed(5)}` : '—'}
        </dd>
      </dl>
      {!individual && (
        <p className="border-t border-line px-2.5 py-1.5 text-fg-dim">
          Zoomez au niveau {individualZoom} pour voir chaque SSID.
        </p>
      )}
    </section>
  )
}
