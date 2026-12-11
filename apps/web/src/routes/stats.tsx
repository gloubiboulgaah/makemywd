import {
  type AreaCount,
  DEVICE_CLASS_INFO,
  type DeviceClass,
  ENCRYPTION_LABELS,
  encryptionColors,
  type GeneralStats,
  OPERATOR_LABELS,
  type Operator,
  REJECT_REASONS,
  ROBUSTNESS_LABELS,
  type StatsTab,
} from '@makemywd/shared'
import { getRouteApi, Link } from '@tanstack/react-router'
import { Tabs } from 'radix-ui'
import { useMemo } from 'react'
import { fmtDate, fmtInt, fmtMs } from '../format.ts'
import { usePalette } from '../settings/palette.ts'
import {
  bleQuery,
  classQuery,
  deviceQuery,
  generalQuery,
  geoQuery,
  processingQuery,
  radioQuery,
  ssidQuery,
  timelineQuery,
} from '../stats/api.ts'
import { Chart } from '../stats/Chart.tsx'
import {
  channelBars,
  encryptionOverTime,
  networksOverTime,
  octetBars,
  simpleBars,
} from '../stats/charts.ts'
import { BarList, DonutPanel, Loaded, Panel, pctOf, TimePanel } from '../stats/ui.tsx'

const route = getRouteApi('/app/stats')

const TABS: { id: StatsTab; label: string }[] = [
  { id: 'general', label: 'Général' },
  { id: 'ssids', label: 'SSID / Constructeurs' },
  { id: 'classes', label: 'Classement / Opérateurs' },
  { id: 'ble', label: 'Bluetooth' },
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
        <Tabs.Content value="classes">
          <ClassTab />
        </Tabs.Content>
        <Tabs.Content value="ble">
          <BleTab />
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

// ——— Onglets ———

function GeneralTab() {
  const p = usePalette()
  const enc = encryptionColors(p.security, p.unknown)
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
                color: enc[e.key],
              }))}
            />
            <DonutPanel
              title="Robustesse Wi-Fi (coloration de la carte)"
              items={g.robustness.map((r) => ({
                name: r.level === null ? 'Inconnue' : (ROBUSTNESS_LABELS[r.level] ?? '?'),
                value: r.n,
                color: r.level === null ? p.unknown : (p.security[r.level] ?? p.unknown),
              }))}
            />
            <p className="text-xs text-fg-dim">
              Chiffrement : protocole annoncé. Robustesse : le même niveau, abaissé si le réseau
              annonce WPS ou TKIP ; c’est elle que colore la carte.{' '}
              <Link to="/help" hash="chiffrements" className="text-accent-fg hover:underline">
                Détail des chiffrements
              </Link>
            </p>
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
              smoothing={false}
            />
            <p className="text-xs text-fg-dim">
              Survolez pour lire la minute exacte ; les bandes de fond regroupent chaque jour avec
              son total. Sélectionnez une plage ou utilisez la molette pour zoomer jusqu’à la
              minute, double-cliquez pour revenir. Le lissage fait une moyenne glissante sur N
              minutes. Un réseau compte à la minute de sa première observation.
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
  const p = usePalette()
  const macColors = { universal: p.stats.macUniversal, local: p.stats.macLocal, unknown: p.unknown }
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
                    ? 'Locale (virtuelle ou aléatoire)'
                    : 'Sans objet (BLE)',
              value: k.n,
              color: macColors[k.key],
            }))}
          />
        </div>
      )}
    </Loaded>
  )
}

function RadioTab() {
  const p = usePalette()
  return (
    <Loaded query={radioQuery}>
      {(r) => (
        <div className="grid gap-3 p-3 xl:grid-cols-2">
          <Panel title="Réseaux Wi-Fi par canal">
            {r.channels.length ? (
              <Chart option={channelBars(r.channels, p)} label="Réseaux Wi-Fi par canal" />
            ) : (
              <p className="text-sm text-fg-dim">Aucun canal connu.</p>
            )}
          </Panel>
          <Panel title="Premier octet des adresses MAC Wi-Fi">
            {r.octets.length ? (
              <Chart option={octetBars(r.octets, p)} label="Premier octet des adresses MAC Wi-Fi" />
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

const classLabel = (k: string) => DEVICE_CLASS_INFO[k as DeviceClass]?.label ?? k
const operatorLabel = (k: string) =>
  k === 'none' ? 'Aucun opérateur déduit' : (OPERATOR_LABELS[k as Operator] ?? k)

function ClassTab() {
  const p = usePalette()
  return (
    <Loaded query={classQuery}>
      {(c) => {
        const wifi = c.classes.reduce((s, x) => s + x.n, 0)
        const ops = c.operators.filter((o) => o.key !== 'none')
        return (
          <div className="grid gap-3 p-3 lg:grid-cols-2">
            <Panel
              title="Nature probable des réseaux Wi-Fi"
              aside={
                <Link
                  to="/help"
                  hash="classement"
                  className="text-xs text-accent-fg hover:underline"
                >
                  Comment c’est déduit
                </Link>
              }
            >
              <BarList
                items={c.classes.map((x) => ({ key: x.key, label: classLabel(x.key), n: x.n }))}
                total={wifi}
              />
            </Panel>
            <Panel
              title="Réseaux à SSID masqué"
              aside={
                <span className="num text-xs text-fg-dim">
                  {fmtInt(c.hiddenWithParent)} / {fmtInt(c.hidden)} rattachés à un réseau nommé
                </span>
              }
            >
              <BarList
                items={c.hiddenClasses.map((x) => ({
                  key: x.key,
                  label: classLabel(x.key),
                  n: x.n,
                }))}
                total={c.hidden}
                empty="Aucun réseau masqué."
              />
            </Panel>
            <DonutPanel
              title="Opérateurs (réseaux Wi-Fi)"
              items={c.operators.map((o, i) => ({
                name: operatorLabel(o.key),
                value: o.n,
                color: o.key === 'none' ? p.stats.other : (p.stats.categorical[i] ?? p.stats.other),
              }))}
            />
            <Panel title="Opérateur : indice retenu">
              {ops.length === 0 ? (
                <p className="text-sm text-fg-dim">Aucun opérateur déduit.</p>
              ) : (
                <OperatorSources rows={c.operatorSources} />
              )}
            </Panel>
            <Panel title="Constructeur des adresses locales (Wi-Fi)" className="lg:col-span-2">
              <BarList
                items={[
                  {
                    key: 'sibling',
                    label: 'Déduit d’un réseau voisin du même appareil',
                    n: c.vendorGuess.sibling,
                  },
                  {
                    key: 'cleared',
                    label: 'Déduit de l’adresse, bit local effacé',
                    n: c.vendorGuess.cleared,
                  },
                  {
                    key: 'none',
                    label: 'Inconnu (adresse aléatoire probable)',
                    n: c.vendorGuess.none,
                  },
                ]}
                total={c.vendorGuess.sibling + c.vendorGuess.cleared + c.vendorGuess.none}
              />
            </Panel>
          </div>
        )
      }}
    </Loaded>
  )
}

function OperatorSources({
  rows,
}: {
  rows: { key: string; ssid: number; sibling: number; vendor: number }[]
}) {
  return (
    <table className="w-full text-sm">
      <thead className="text-left text-xs text-fg-dim">
        <tr className="border-b border-line">
          <th className="py-1 font-normal">Opérateur</th>
          <th className="py-1 text-right font-normal">SSID d’usine</th>
          <th className="py-1 text-right font-normal">Réseau voisin</th>
          <th className="py-1 text-right font-normal">Constructeur</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} className="border-b border-line last:border-0">
            <td className="py-1">{operatorLabel(r.key)}</td>
            <td className="num py-1 text-right">{fmtInt(r.ssid)}</td>
            <td className="num py-1 text-right">{fmtInt(r.sibling)}</td>
            <td className="num py-1 text-right">{fmtInt(r.vendor)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function BleTab() {
  const p = usePalette()
  return <Loaded query={bleQuery}>{(b) => <BleContent b={b} bar={p.stats.bar} />}</Loaded>
}

function BleContent({ b, bar }: { b: import('@makemywd/shared').BleStats; bar: string }) {
  const rssi = useMemo(
    () =>
      simpleBars(
        b.rssi.map((r) => ({ label: `${r.key} dBm`, n: r.n })),
        bar,
        'appareils',
      ),
    [b.rssi, bar],
  )
  const days = useMemo(
    () =>
      simpleBars(
        b.days.map((d) => ({ label: `${d.key.slice(8, 10)}/${d.key.slice(5, 7)}`, n: d.n })),
        bar,
        'nouveaux',
      ),
    [b.days, bar],
  )
  if (b.total === 0)
    return <p className="p-3 text-sm text-fg-dim">Aucun appareil Bluetooth pour l’instant.</p>
  return (
    <div className="grid gap-3 p-3 lg:grid-cols-2">
      <Panel title="Appareils Bluetooth">
        <dl className="grid grid-cols-[1fr_auto] text-sm">
          {(
            [
              ['Appareils', fmtInt(b.total)],
              ['Avec un nom annoncé', `${fmtInt(b.named)} (${pctOf(b.named, b.total)})`],
              ['Sans nom', fmtInt(b.total - b.named)],
            ] as const
          ).map(([k, v]) => (
            <div key={k} className="col-span-2 grid grid-cols-subgrid border-b border-line py-1.5">
              <dt className="text-fg-dim">{k}</dt>
              <dd className="num text-right">{v}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-2 text-xs text-fg-dim">
          Un scan BLE ne voit ni le chiffrement (négocié à l’appairage) ni, le plus souvent, le
          constructeur : la plupart des appareils changent d’adresse aléatoire toutes les 15 minutes
          environ. Seuls le nom (facultatif), le type annoncé et le signal sont exploitables.
        </p>
      </Panel>
      <Panel title="Noms annoncés les plus fréquents">
        <BarList
          items={b.names.map((n) => ({ key: n.key, label: n.key, n: n.n }))}
          empty="Aucun nom annoncé."
        />
      </Panel>
      <Panel title="Nature probable (d’après le nom)">
        <BarList
          items={b.classes.map((x) => ({ key: x.key, label: classLabel(x.key), n: x.n }))}
          total={b.total}
        />
      </Panel>
      <Panel title="Type annoncé par l’application (AuthMode)">
        <BarList
          items={b.kinds.map((k) => ({ key: k.key, label: k.key, n: k.n }))}
          total={b.total}
        />
      </Panel>
      <Panel title="Meilleur signal reçu">
        <Chart option={rssi} label="Appareils Bluetooth par tranche de signal" className="h-56" />
      </Panel>
      <Panel title="Nouveaux appareils par jour">
        <Chart option={days} label="Nouveaux appareils Bluetooth par jour" className="h-56" />
      </Panel>
    </div>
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
