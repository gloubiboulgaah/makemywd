import {
  CHANNEL_BANDS,
  CHANNEL_UNKNOWN,
  COLORING_INFO,
  type Coloring,
  QOS_STOPS,
  SECURITY_COLORS,
  SECURITY_LABELS,
  SECURITY_UNKNOWN,
} from '@makemywd/shared'
import { Ramp } from './ColoringSelect.tsx'
import { groundCellSize } from './geo.ts'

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
  if (coloring === 'security') {
    return (
      <ul className="grid grid-cols-2 gap-x-3 gap-y-0.5">
        {SECURITY_LABELS.map((l, i) => (
          <Key key={l} color={SECURITY_COLORS[i] ?? SECURITY_UNKNOWN}>
            {l}
          </Key>
        ))}
        <Key color={SECURITY_UNKNOWN}>Inconnue</Key>
      </ul>
    )
  }
  if (coloring === 'channel') {
    return (
      <ul className="flex flex-col gap-0.5">
        {CHANNEL_BANDS.map((b) => (
          <li key={b.label} className="flex items-center gap-2">
            <Ramp colors={b.colors} className="h-2.5 w-16" />
            {b.label}
          </li>
        ))}
        <Key color={CHANNEL_UNKNOWN}>Sans canal (BLE, cellule)</Key>
      </ul>
    )
  }
  // Même sens que le menu Coloring (comme WiGLE) : dense à gauche.
  const ends = coloring === 'qos' ? ['0', '7'] : ['dense', 'épars']
  const colors = coloring === 'qos' ? QOS_STOPS.map(([, c]) => c) : COLORING_INFO.density.ramp
  return (
    <div className="flex flex-col gap-0.5">
      <Ramp colors={colors} className="h-2.5 w-full" />
      <div className="flex justify-between text-fg-dim">
        <span className={coloring === 'qos' ? 'num' : ''}>{ends[0]}</span>
        <span className={coloring === 'qos' ? 'num' : ''}>{ends[1]}</span>
      </div>
    </div>
  )
}

/** Légende de la coloration + ligne d'état (zoom, taille réelle des cellules, curseur). */
export function Legend({ coloring, zoom, lat, cursor, individualZoom }: Props) {
  const tileZoom = Math.floor(zoom)
  const individual = tileZoom >= individualZoom
  const size = groundCellSize(tileZoom, lat)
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
          {individual
            ? 'un réseau'
            : size >= 1000
              ? `${(size / 1000).toFixed(1)} km`
              : `${Math.round(size)} m`}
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
