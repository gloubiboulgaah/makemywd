import { ENCRYPTION_LABELS, encryptionColors, type GeneralStats } from '@makemywd/shared'
import { lazy, Suspense } from 'react'
import { fmtDate, fmtInt } from '../format.ts'
import { paletteChannelColor } from '../map/colorings.ts'
import { usePalette } from '../settings/palette.ts'
import { generalQuery, radioQuery, ssidQuery, timelineQuery } from '../stats/api.ts'
import {
  BANDS,
  bandsOf,
  encryptionOverTime,
  networksOverTime,
  topWithOther,
} from '../stats/charts.ts'
import { DonutPanel, Loaded, pctOf, TimePanel } from '../stats/ui.tsx'

// MapLibre et ECharts restent dans des morceaux chargés à la demande.
const HomeMap = lazy(() => import('../home/HomeMap.tsx').then((m) => ({ default: m.HomeMap })))

export function HomePage() {
  const p = usePalette()
  const BAND_COLORS = [6, 36, 1005].map((c) => paletteChannelColor(p, c))
  const encColors = encryptionColors(p.security, p.unknown)
  const CATEGORICAL = p.stats.categorical
  const OTHER_COLOR = p.stats.other
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <Loaded query={generalQuery}>{(g) => <KeyFigures g={g} />}</Loaded>
      <div className="grid flex-1 gap-3 p-3 lg:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-3">
          <Loaded query={generalQuery}>
            {(g) => (
              <>
                <DonutPanel
                  title="Chiffrement Wi-Fi"
                  items={g.encryption.map((e) => ({
                    name: ENCRYPTION_LABELS[e.key],
                    value: e.n,
                    color: encColors[e.key],
                  }))}
                />
                <DonutPanel
                  title="Types de réseaux"
                  items={[
                    { name: 'Wi-Fi', value: g.wifi, color: CATEGORICAL[0] ?? OTHER_COLOR },
                    { name: 'BT / BLE', value: g.bt, color: CATEGORICAL[1] ?? OTHER_COLOR },
                    { name: 'Cellules', value: g.cells, color: CATEGORICAL[2] ?? OTHER_COLOR },
                  ]}
                />
              </>
            )}
          </Loaded>
          <Loaded query={radioQuery}>
            {(r) => {
              const b = bandsOf(r.channels)
              return (
                <DonutPanel
                  title="Bandes Wi-Fi"
                  items={BANDS.map((k, i) => ({
                    name: k,
                    value: b[k],
                    color: BAND_COLORS[i] ?? OTHER_COLOR,
                  }))}
                />
              )
            }}
          </Loaded>
          <Loaded query={ssidQuery}>
            {(s) => (
              <DonutPanel
                title="Constructeurs principaux"
                items={topWithOther(s.vendors, 5).map((v, i) => ({
                  name: v.key,
                  value: v.n,
                  color: v.key === 'Autres' ? OTHER_COLOR : (CATEGORICAL[i] ?? OTHER_COLOR),
                }))}
              />
            )}
          </Loaded>
        </div>
        <div className="flex min-w-0 flex-col gap-3 lg:col-span-2">
          <section aria-label="Carte" className="h-[34rem] border border-line bg-panel">
            <Suspense fallback={<p className="p-3 text-sm text-fg-dim">Chargement de la carte…</p>}>
              <HomeMap />
            </Suspense>
          </section>
          <Loaded query={timelineQuery}>
            {(t) => (
              <>
                <TimePanel
                  title="Réseaux Wi-Fi dans le temps"
                  timeline={t}
                  build={networksOverTime}
                />
                <TimePanel
                  title="Chiffrement Wi-Fi dans le temps"
                  timeline={t}
                  build={encryptionOverTime}
                  smoothing={false}
                />
              </>
            )}
          </Loaded>
        </div>
      </div>
    </div>
  )
}

function KeyFigures({ g }: { g: GeneralStats }) {
  const figures: [string, React.ReactNode, string?][] = [
    ['Réseaux Wi-Fi uniques', fmtInt(g.wifi), `+ ${fmtInt(g.bt)} BT, ${fmtInt(g.cells)} cellules`],
    ['Nouveaux aujourd’hui', fmtInt(g.newToday), `hier : ${fmtInt(g.newYesterdayLocated)}`],
    ['Observations Wi-Fi', fmtInt(g.wifiObservations)],
    ['Ouverts ou fragiles', pctOf(g.fragile, g.wifi), `${fmtInt(g.fragile)} réseaux`],
    [
      'Dernier import',
      g.lastImport ? fmtDate(g.lastImport) : 'aucun',
      `${fmtInt(g.filesDone)} fichiers traités`,
    ],
  ]
  return (
    <section
      aria-label="Chiffres clés"
      className="grid shrink-0 grid-cols-2 border-b border-line bg-panel sm:grid-cols-3 lg:grid-cols-5"
    >
      {figures.map(([label, value, sub]) => (
        <div key={label} className="border-r border-b border-line px-4 py-3 lg:border-b-0">
          <p className="text-xs text-fg-dim">{label}</p>
          <p className="num mt-1 text-xl whitespace-nowrap text-fg">{value}</p>
          {sub && <p className="mt-0.5 text-xs text-fg-faint">{sub}</p>}
        </div>
      ))}
    </section>
  )
}
