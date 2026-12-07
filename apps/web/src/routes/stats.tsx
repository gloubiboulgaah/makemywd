import {
  type AreaCount,
  ENCRYPTION_COLORS,
  ENCRYPTION_LABELS,
  type GeneralStats,
  MAC_KIND_COLORS,
  REJECT_REASONS,
  STATS_BAR_COLOR,
  type StatsTab,
  type Timeline,
} from '@makemywd/shared'
import { useQuery } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import { Tabs } from 'radix-ui'
import { useId, useMemo, useState } from 'react'
import { fmtDate, fmtInt, fmtMs } from '../format.ts'
import {
  deviceQuery,
  generalQuery,
  geoQuery,
  processingQuery,
  radioQuery,
  type StatsQuery,
  ssidQuery,
  timelineQuery,
} from '../stats/api.ts'
import { Chart, themeColors } from '../stats/Chart.tsx'
import {
  type ChartOption,
  channelBars,
  donut,
  encryptionOverTime,
  networksOverTime,
  octetBars,
} from '../stats/charts.ts'

const route = getRouteApi('/app/stats')

const TABS: { id: StatsTab; label: string }[] = [
  { id: 'general', label: 'Général' },
  { id: 'ssids', label: 'SSID / Constructeurs' },
  { id: 'radio', label: 'Octet / Canal / Fichier' },
  { id: 'geo', label: 'Géographique' },
  { id: 'devices', label: 'Appareils' },
  { id: 'processing', label: 'Traitement' },
]

export function StatsPage() {
  const { tab } = route.useSearch()
  const navigate = route.useNavigate()
  return (
    <Tabs.Root
      value={tab}
      onValueChange={(t) =>
        navigate({ to: '/stats', search: { tab: t as StatsTab }, replace: true })
      }
      className="flex min-h-0 flex-1 flex-col"
    >
      <Tabs.List
        aria-label="Onglets des statistiques"
        className="flex shrink-0 overflow-x-auto border-b border-line bg-panel"
      >
        {TABS.map((t) => (
          <Tabs.Trigger
            key={t.id}
            value={t.id}
            className="h-9 shrink-0 border-r border-line px-4 text-sm text-fg-dim hover:text-fg focus-visible:outline-1 focus-visible:outline-accent data-[state=active]:bg-raise data-[state=active]:text-fg data-[state=active]:shadow-[inset_0_-1px_0_var(--color-accent)]"
          >
            {t.label}
          </Tabs.Trigger>
        ))}
      </Tabs.List>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <Tabs.Content value="general">
          <GeneralTab />
        </Tabs.Content>
        <Tabs.Content value="ssids">
          <SsidTab />
        </Tabs.Content>
        <Tabs.Content value="radio">
          <RadioTab />
        </Tabs.Content>
        <Tabs.Content value="geo">
          <GeoTab />
        </Tabs.Content>
        <Tabs.Content value="devices">
          <DevicesTab />
        </Tabs.Content>
        <Tabs.Content value="processing">
          <ProcessingTab />
        </Tabs.Content>
      </div>
    </Tabs.Root>
  )
}

// ——— Briques ———

/** Charge une requête et affiche son état ; rend `children` avec les données. */
function Loaded<T>({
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

function Panel({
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

const pctOf = (n: number, total: number) =>
  total ? `${(Math.round((n / total) * 1000) / 10).toLocaleString('fr-FR')} %` : '–'

/** Classement en barres horizontales (HTML : lisible, accessible, sans canvas). */
function BarList({
  items,
  empty = 'Aucune donnée.',
  total,
}: {
  items: { key: string; label: string; n: number }[]
  empty?: string
  total?: number
}) {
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
                style={{ width: `${(i.n / max) * 100}%`, background: STATS_BAR_COLOR }}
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
function DonutLegend({ items }: { items: { name: string; value: number; color: string }[] }) {
  const total = items.reduce((s, i) => s + i.value, 0)
  return (
    <table className="text-sm">
      <tbody>
        {items.map((i) => (
          <tr key={i.name}>
            <td className="py-0.5 pr-2">
              <span className="flex items-center gap-1.5">
                <span aria-hidden className="size-2.5 shrink-0" style={{ background: i.color }} />
                {i.name}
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

function DonutPanel({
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
function TimePanel({
  title,
  timeline,
  build,
}: {
  title: string
  timeline: Timeline
  build: (t: Timeline, smooth: number) => ChartOption
}) {
  const [smooth, setSmooth] = useState(1)
  const id = useId()
  const option = useMemo(() => build(timeline, smooth), [build, timeline, smooth])
  return (
    <Panel
      title={title}
      aside={
        <label htmlFor={id} className="flex items-center gap-1.5 text-xs text-fg-dim">
          Lissage (jours)
          <input
            id={id}
            type="number"
            min={1}
            max={90}
            value={smooth}
            onChange={(e) => setSmooth(Math.min(90, Math.max(1, Number(e.target.value) || 1)))}
            className="field num h-7 w-14 px-1.5"
          />
        </label>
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

// ——— Onglets ———

function GeneralTab() {
  return (
    <div className="grid gap-3 p-3 xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
      <Loaded query={generalQuery}>
        {(g) => (
          <div className="flex flex-col gap-3">
            <CountsTable g={g} />
            <DonutPanel
              title="Chiffrement Wi-Fi"
              items={g.encryption.map((e) => ({
                name: ENCRYPTION_LABELS[e.key],
                value: e.n,
                color: ENCRYPTION_COLORS[e.key],
              }))}
            />
          </div>
        )}
      </Loaded>
      <Loaded query={timelineQuery}>
        {(t) => (
          <div className="flex min-w-0 flex-col gap-3">
            <TimePanel title="Réseaux Wi-Fi dans le temps" timeline={t} build={networksOverTime} />
            <TimePanel
              title="Chiffrement Wi-Fi dans le temps"
              timeline={t}
              build={encryptionOverTime}
            />
            <p className="text-xs text-fg-dim">
              Survolez pour lire les valeurs. Sélectionnez une plage pour zoomer, double-cliquez
              pour revenir. Le lissage fait une moyenne glissante sur N jours. Les jours sont ceux
              de la première observation de chaque réseau.
            </p>
          </div>
        )}
      </Loaded>
    </div>
  )
}

function CountsTable({ g }: { g: GeneralStats }) {
  const rows: [string, React.ReactNode][] = [
    ['Réseaux Wi-Fi uniques', fmtInt(g.wifi)],
    ['Réseaux Wi-Fi avec position', fmtInt(g.wifiLocated)],
    ['Observations Wi-Fi', fmtInt(g.wifiObservations)],
    ['Appareils BT / BLE', fmtInt(g.bt)],
    ['Appareils BT / BLE avec position', fmtInt(g.btLocated)],
    ['Cellules', fmtInt(g.cells)],
    ['Cellules avec position', fmtInt(g.cellsLocated)],
    [
      'Réseaux à SSID par défaut',
      <>
        {fmtInt(g.defaultSsid)}{' '}
        <span className="text-fg-dim">({pctOf(g.defaultSsid, g.wifi)})</span>
      </>,
    ],
    ['Nouveaux réseaux aujourd’hui', fmtInt(g.newToday)],
    ['Nouveaux aujourd’hui avec position', fmtInt(g.newTodayLocated)],
    ['Nouveaux hier avec position', fmtInt(g.newYesterdayLocated)],
    ['Fichiers traités', fmtInt(g.filesDone)],
    ['Fichiers importés aujourd’hui', fmtInt(g.filesToday)],
    ['Fichiers il y a 1 jour / 2 jours', `${fmtInt(g.files1DayAgo)} / ${fmtInt(g.files2DaysAgo)}`],
    ['Fichiers en file d’attente', fmtInt(g.filesQueued)],
  ]
  return (
    <section aria-label="Chiffres clés" className="border border-line bg-panel">
      <dl className="grid grid-cols-[1fr_auto] text-sm">
        {rows.map(([k, v]) => (
          <div
            key={k}
            className="col-span-2 grid grid-cols-subgrid border-b border-line px-3 py-1.5"
          >
            <dt className="text-fg-dim">{k}</dt>
            <dd className="num text-right">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="px-3 py-2 text-xs text-fg-faint">
        Les observations sans position GPS sont rejetées à l’import : chaque réseau a une position.
        Jours comptés dans le fuseau {g.timeZone}.
      </p>
    </section>
  )
}

function SsidTab() {
  return (
    <Loaded query={ssidQuery}>
      {(s) => (
        <div className="grid gap-3 p-3 lg:grid-cols-2 2xl:grid-cols-3">
          <Panel
            title="SSID les plus fréquents"
            aside={<span className="num text-xs text-fg-dim">masqués : {fmtInt(s.hidden)}</span>}
          >
            <BarList items={s.ssids.map((i) => ({ key: i.key, label: i.key, n: i.n }))} />
          </Panel>
          <Panel title="Constructeurs les plus fréquents">
            <BarList
              items={s.vendors.map((i) => ({ key: i.key, label: i.key, n: i.n }))}
              empty="Aucun constructeur identifié (base OUI : pnpm data:oui)."
            />
          </Panel>
          <DonutPanel
            title="Type d’adresse MAC (hors cellules)"
            items={s.macKinds.map((k) => ({
              name:
                k.key === 'universal'
                  ? 'Universelle'
                  : k.key === 'local'
                    ? 'Locale (aléatoire)'
                    : 'Inconnue',
              value: k.n,
              color: MAC_KIND_COLORS[k.key],
            }))}
          />
        </div>
      )}
    </Loaded>
  )
}

function RadioTab() {
  return (
    <Loaded query={radioQuery}>
      {(r) => (
        <div className="grid gap-3 p-3 xl:grid-cols-2">
          <Panel title="Réseaux Wi-Fi par canal">
            {r.channels.length ? (
              <Chart option={channelBars(r.channels)} label="Réseaux Wi-Fi par canal" />
            ) : (
              <p className="text-sm text-fg-dim">Aucun canal connu.</p>
            )}
          </Panel>
          <Panel title="Premier octet des adresses MAC Wi-Fi">
            {r.octets.length ? (
              <Chart option={octetBars(r.octets)} label="Premier octet des adresses MAC Wi-Fi" />
            ) : (
              <p className="text-sm text-fg-dim">Aucune adresse.</p>
            )}
          </Panel>
          <Panel title="Fichiers par application source" className="xl:col-span-2">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-fg-dim">
                <tr className="border-b border-line">
                  <th className="py-1 font-normal">Application (pré-en-tête)</th>
                  <th className="py-1 text-right font-normal">Fichiers</th>
                  <th className="py-1 text-right font-normal">Observations acceptées</th>
                </tr>
              </thead>
              <tbody>
                {r.apps.map((a) => (
                  <tr key={a.key} className="border-b border-line last:border-0">
                    <td className="py-1">{a.key}</td>
                    <td className="num py-1 text-right">{fmtInt(a.files)}</td>
                    <td className="num py-1 text-right">{fmtInt(a.rows)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        </div>
      )}
    </Loaded>
  )
}

const areaItems = (rows: AreaCount[]) =>
  rows.map((a) => ({ key: a.code ?? a.name, label: a.name, n: a.n }))

function GeoTab() {
  return (
    <Loaded query={geoQuery}>
      {(g) => {
        const total = g.countries.reduce((s, c) => s + c.n, 0) + g.outside
        const empty = 'Aucune limite chargée (pnpm data:admin).'
        return (
          <div className="grid gap-3 p-3 lg:grid-cols-2">
            <Panel
              title="Pays"
              aside={
                <span className="num text-xs text-fg-dim">hors zones : {fmtInt(g.outside)}</span>
              }
            >
              <BarList items={areaItems(g.countries)} total={total} empty={empty} />
            </Panel>
            <Panel title="Régions">
              <BarList items={areaItems(g.regions)} total={total} empty={empty} />
            </Panel>
            <Panel title="Départements">
              <BarList items={areaItems(g.departments)} total={total} empty={empty} />
            </Panel>
            <Panel title="Communes (50 premières)">
              <BarList items={areaItems(g.communes)} total={total} empty={empty} />
            </Panel>
          </div>
        )
      }}
    </Loaded>
  )
}

function DevicesTab() {
  return (
    <Loaded query={deviceQuery}>
      {(d) => (
        <div className="p-3">
          <Panel title="Appareils et firmwares sources">
            {d.devices.length === 0 ? (
              <p className="text-sm text-fg-dim">Aucun fichier traité.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-fg-dim">
                    <tr className="border-b border-line">
                      <th className="py-1 pr-3 font-normal">Marque</th>
                      <th className="py-1 pr-3 font-normal">Modèle</th>
                      <th className="py-1 pr-3 font-normal">Carte</th>
                      <th className="py-1 pr-3 font-normal">Version</th>
                      <th className="py-1 pr-3 font-normal">Application</th>
                      <th className="py-1 pr-3 text-right font-normal">Fichiers</th>
                      <th className="py-1 pr-3 text-right font-normal">Observations</th>
                      <th className="py-1 pr-3 text-right font-normal">Nouveaux réseaux</th>
                      <th className="py-1 pr-3 font-normal">Premier import</th>
                      <th className="py-1 font-normal">Dernier import</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.devices.map((v) => (
                      <tr key={v.key} className="border-b border-line last:border-0">
                        <td className="py-1 pr-3">{v.brand ?? '–'}</td>
                        <td className="py-1 pr-3">{v.model ?? '–'}</td>
                        <td className="py-1 pr-3">{v.board ?? '–'}</td>
                        <td className="num py-1 pr-3">{v.release ?? '–'}</td>
                        <td className="py-1 pr-3">{v.appRelease ?? '–'}</td>
                        <td className="num py-1 pr-3 text-right">{fmtInt(v.files)}</td>
                        <td className="num py-1 pr-3 text-right">{fmtInt(v.rows)}</td>
                        <td className="num py-1 pr-3 text-right">{fmtInt(v.newNetworks)}</td>
                        <td className="num py-1 pr-3">{fmtDate(v.first)}</td>
                        <td className="num py-1">{fmtDate(v.last)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </div>
      )}
    </Loaded>
  )
}

const STATUS: Record<string, string> = {
  queued: 'En file',
  parsing: 'Analyse',
  recalc: 'Recalcul',
  done: 'Terminé',
  error: 'Erreur',
  deleting: 'Suppression',
}

function ProcessingTab() {
  return (
    <Loaded query={processingQuery}>
      {(p) => (
        <div className="grid gap-3 p-3 xl:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
          <Panel title="Lignes rejetées par motif">
            <BarList
              items={p.rejects.map((r) => ({
                key: r.key,
                label: REJECT_REASONS[r.key as keyof typeof REJECT_REASONS] ?? r.key,
                n: r.n,
              }))}
              empty="Aucun rejet."
            />
          </Panel>
          <Panel title="Historique des imports">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-fg-dim">
                  <tr className="border-b border-line">
                    <th className="py-1 pr-3 font-normal">Fichier</th>
                    <th className="py-1 pr-3 font-normal">État</th>
                    <th className="py-1 pr-3 font-normal">Importé</th>
                    <th className="py-1 pr-3 text-right font-normal">Lignes</th>
                    <th className="py-1 pr-3 text-right font-normal">Acceptées</th>
                    <th className="py-1 pr-3 text-right font-normal">Rejetées</th>
                    <th className="py-1 pr-3 text-right font-normal">Doublons</th>
                    <th className="py-1 pr-3 text-right font-normal">Lignes/s</th>
                    <th className="py-1 pr-3 text-right font-normal">Analyse</th>
                    <th className="py-1 text-right font-normal">Recalcul</th>
                  </tr>
                </thead>
                <tbody>
                  {p.files.map((f) => (
                    <tr key={f.id} className="border-b border-line last:border-0">
                      <td className="max-w-56 truncate py-1 pr-3" title={f.filename}>
                        {f.filename}
                      </td>
                      <td className={`py-1 pr-3 ${f.status === 'error' ? 'text-danger' : ''}`}>
                        {STATUS[f.status] ?? f.status}
                      </td>
                      <td className="num py-1 pr-3">{fmtDate(f.uploadedAt)}</td>
                      <td className="num py-1 pr-3 text-right">{fmtInt(f.rowsTotal)}</td>
                      <td className="num py-1 pr-3 text-right">{fmtInt(f.rowsAccepted)}</td>
                      <td className="num py-1 pr-3 text-right">{fmtInt(f.rowsRejected)}</td>
                      <td className="num py-1 pr-3 text-right">{fmtInt(f.rowsDuplicate)}</td>
                      <td className="num py-1 pr-3 text-right">{fmtInt(f.rowsPerSec)}</td>
                      <td className="num py-1 pr-3 text-right">{fmtMs(f.parseMs)}</td>
                      <td className="num py-1 text-right">{fmtMs(f.recalcMs)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>
      )}
    </Loaded>
  )
}
