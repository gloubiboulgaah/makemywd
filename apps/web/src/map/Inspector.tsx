import {
  DEVICE_CLASS_INFO,
  type DeviceClass,
  type MapFilter,
  type NetworkDetail,
  OPERATOR_LABELS,
  type Operator,
  type Palette,
  SECURITY_LABELS,
  securityFlaws,
} from '@makemywd/shared'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { fmtDate } from '../format.ts'
import { usePalette } from '../settings/palette.ts'
import { cellQuery, networkQuery } from './api.ts'
import { paletteChannelColor } from './colorings.ts'
import type { MapPick } from './MapCanvas.tsx'

const TYPE_LABELS: Record<string, string> = {
  wifi: 'Wi-Fi',
  ble: 'BLE',
  bt: 'Bluetooth',
  gsm: 'GSM',
  lte: 'LTE',
  wcdma: 'WCDMA',
  cdma: 'CDMA',
  nr: '5G NR',
}

function Swatch({ color }: { color: string }) {
  return (
    <span aria-hidden className="inline-block size-2.5 shrink-0" style={{ background: color }} />
  )
}

const levelColor = (p: Palette, level: number | null) =>
  level === null ? p.unknown : (p.security[level] ?? p.unknown)

const isBluetooth = (t: string) => t === 'ble' || t === 'bt'

const GUESS_SRC = {
  sibling: 'déduit d’un réseau voisin du même appareil',
  cleared: 'déduit de l’adresse, bit local effacé',
}
const OPERATOR_SRC = {
  ssid: 'd’après le SSID',
  sibling: 'd’après un réseau voisin du même appareil',
  vendor: 'd’après le constructeur',
}

/** Constructeur : OUI, sinon déduit (adresse locale), sinon pourquoi il est inconnu. */
function VendorValue({ n }: { n: NetworkDetail }) {
  if (n.ouiVendor) return <>{n.ouiVendor}</>
  if (n.vendorGuess)
    return (
      <span className="flex flex-col">
        <span>{n.vendorGuess}</span>
        {n.vendorGuessSrc && (
          <span className="text-xs text-fg-dim">{GUESS_SRC[n.vendorGuessSrc]}</span>
        )}
      </span>
    )
  return (
    <span className="text-fg-faint">
      {isBluetooth(n.netType)
        ? 'Inconnu (adresse BLE souvent aléatoire)'
        : n.macKind === 'local'
          ? 'Inconnu (adresse locale)'
          : 'Inconnu'}
    </span>
  )
}

function SecurityValue({ level, auth }: { level: number | null; auth?: string | null }) {
  const label = level === null ? 'Inconnue' : SECURITY_LABELS[level]
  const p = usePalette()
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <Swatch color={levelColor(p, level)} />
      <span className="whitespace-nowrap">{label}</span>
      {auth && <span className="num truncate text-xs text-fg-faint">{auth}</span>}
    </span>
  )
}

function Row({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-fg-dim">{k}</dt>
      <dd className="min-w-0">{children}</dd>
    </>
  )
}

function NetworkCard({
  bssid,
  onBack,
  onOpen,
}: {
  bssid: string
  onBack?: () => void
  onOpen?: (bssid: string) => void
}) {
  const q = useQuery(networkQuery(bssid))
  const p = usePalette()
  if (q.isPending) return <p className="p-3 text-sm text-fg-dim">Chargement…</p>
  if (q.isError) return <p className="p-3 text-sm text-danger">{q.error.message}</p>
  const n = q.data
  const band = n.frequency && n.frequency >= 5925 ? 1000 + (n.channel ?? 0) : n.channel
  const bt = isBluetooth(n.netType)
  const cls = n.deviceClass ? DEVICE_CLASS_INFO[n.deviceClass as DeviceClass] : null
  return (
    <div className="flex flex-col">
      <div className="border-b border-line px-3 py-2">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="mb-1 text-xs text-accent-fg hover:underline"
          >
            Retour
          </button>
        )}
        <h2 className="truncate text-lg font-medium" title={n.ssid ?? undefined}>
          {n.ssid || (
            <span className="text-fg-faint">{bt ? 'Sans nom annoncé' : 'SSID masqué'}</span>
          )}
        </h2>
        <p className="num text-sm text-fg-dim">{n.bssid.toUpperCase()}</p>
        {n.parent && (
          <p className="text-xs text-fg-dim">
            Réseau masqué du même appareil que{' '}
            {onOpen ? (
              <button
                type="button"
                onClick={() => n.parent && onOpen(n.parent.bssid)}
                className="text-accent-fg hover:underline"
              >
                {n.parent.ssid ?? n.parent.bssid.toUpperCase()}
              </button>
            ) : (
              <span className="text-fg">{n.parent.ssid}</span>
            )}
          </p>
        )}
      </div>
      <dl className="grid grid-cols-[7.5rem_1fr] gap-x-2 gap-y-1 px-3 py-2 text-sm">
        <Row k="Constructeur">
          <VendorValue n={n} />
        </Row>
        <Row k="Type">{TYPE_LABELS[n.netType] ?? n.netType}</Row>
        {cls && (
          <Row k="Nature probable">
            <span title={cls.description}>{cls.label}</span>
          </Row>
        )}
        {n.operator && (
          <Row k="Opérateur">
            <span className="flex flex-col">
              <span>{OPERATOR_LABELS[n.operator as Operator] ?? n.operator}</span>
              {n.operatorSrc && (
                <span className="text-xs text-fg-dim">{OPERATOR_SRC[n.operatorSrc]}</span>
              )}
            </span>
          </Row>
        )}
        {bt ? (
          <>
            <Row k="Sécurité">
              <span className="flex flex-col">
                <span className="text-fg-dim">Sans objet</span>
                <span className="text-xs text-fg-faint">
                  Le chiffrement BLE se négocie à l’appairage : un scan ne le voit pas.
                </span>
              </span>
            </Row>
            {n.authMode && (
              <Row k="Type annoncé">
                <span className="num">{n.authMode}</span>
              </Row>
            )}
          </>
        ) : (
          <>
            <Row k="Sécurité">
              <SecurityValue level={n.securityLevel} auth={n.authMode} />
            </Row>
            <Row k="Robustesse">
              <span className="flex min-w-0 items-center gap-1.5">
                <Swatch color={levelColor(p, n.robustness)} />
                {n.robustness === null ? (
                  <span className="text-fg-faint">Inconnue</span>
                ) : (
                  <span className="num">{n.robustness} / 5</span>
                )}
                <span className="text-xs text-fg-dim">
                  {securityFlaws(n.authMode).length > 0
                    ? `failles : ${securityFlaws(n.authMode).join(', ')}`
                    : n.robustness !== null && n.robustness >= 2
                      ? 'aucune faille repérée'
                      : ''}
                </span>
              </span>
            </Row>
          </>
        )}
        {!(bt && !n.channel) && (
          <Row k="Canal">
            {n.channel === null ? (
              <span className="text-fg-faint">—</span>
            ) : (
              <span className="num flex items-center gap-1.5">
                <Swatch color={paletteChannelColor(p, band)} />
                {n.channel}
                {n.frequency ? <span className="text-fg-dim">{n.frequency} MHz</span> : null}
              </span>
            )}
          </Row>
        )}
        <Row k="Meilleur signal">
          <span className="num">{n.bestRssi} dBm</span>
        </Row>
        <Row k="QoS">
          <span className="num">{n.qos} / 7</span>
        </Row>
        <Row k="Observations">
          <span className="num">{n.obsCount}</span>
        </Row>
        <Row k="Sessions">
          <span className="num">{n.sessionCount}</span>
          <span className="text-fg-dim"> sur </span>
          <span className="num">{n.dayCount}</span>
          <span className="text-fg-dim"> jour{n.dayCount > 1 ? 's' : ''}</span>
        </Row>
        <Row k="Première vue">
          <span className="num">{fmtDate(n.firstSeen)}</span>
        </Row>
        <Row k="Dernière vue">
          <span className="num">{fmtDate(n.lastSeen)}</span>
        </Row>
        <Row k="Position">
          <span className="num block">
            {n.lat.toFixed(5)}, {n.lon.toFixed(5)}
          </span>
          {n.geoSigma !== null && (
            <span className="num block text-xs text-fg-dim">
              estimée par le signal, ±{Math.max(1, Math.round(n.geoSigma))} m
            </span>
          )}
        </Row>
        {(n.commune || n.department) && (
          <Row k="Lieu">{[n.commune, n.department].filter(Boolean).join(', ')}</Row>
        )}
      </dl>
      {(n.moved || n.isCommercial) && (
        <ul className="flex flex-col gap-1 border-t border-line px-3 py-2 text-xs">
          {n.moved && (
            <li className="text-warn">
              Déplacé : vu à plusieurs endroits à des périodes distinctes.
            </li>
          )}
          {n.isCommercial && <li className="text-fg-dim">SSID de hotspot commercial connu.</li>}
        </ul>
      )}
      {n.siblings.length > 0 && (
        <div className="border-t border-line px-3 py-2">
          <h3 className="mb-1 text-sm text-fg-dim">Même appareil</h3>
          <ul className="text-xs">
            {n.siblings.map((x) => (
              <li key={x.bssid}>
                <button
                  type="button"
                  disabled={!onOpen}
                  onClick={() => onOpen?.(x.bssid)}
                  className="grid w-full grid-cols-[0.625rem_1fr_auto] items-center gap-x-2 py-0.5 text-left enabled:hover:bg-raise"
                >
                  <Swatch color={levelColor(p, x.securityLevel)} />
                  <span className="truncate">
                    {x.ssid ?? <span className="text-fg-faint">SSID masqué</span>}
                  </span>
                  <span className="num text-fg-dim">{x.bssid.toUpperCase()}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {n.clusters.length > 1 && (
        <div className="border-t border-line px-3 py-2">
          <h3 className="mb-1 text-sm text-fg-dim">Grappes d’observations</h3>
          <table className="num w-full text-xs">
            <thead className="text-left text-fg-faint">
              <tr>
                <th className="font-normal">#</th>
                <th className="font-normal">Obs.</th>
                <th className="font-normal">Du</th>
                <th className="font-normal">Au</th>
              </tr>
            </thead>
            <tbody>
              {n.clusters.map((c) => (
                <tr key={c.clusterNo} className={c.isBest ? 'text-fg' : 'text-fg-dim'}>
                  <td>
                    {c.clusterNo}
                    {c.isBest && <span className="sr-only"> (retenue)</span>}
                    {c.isBest && <span aria-hidden> ●</span>}
                  </td>
                  <td>{c.obsCount}</td>
                  <td>{c.firstSeen.slice(0, 10)}</td>
                  <td>{c.lastSeen.slice(0, 10)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {n.files.length > 0 && (
        <div className="border-t border-line px-3 py-2">
          <h3 className="mb-1 text-sm text-fg-dim">Fichiers sources</h3>
          <ul className="num text-xs">
            {n.files.map((f) => (
              <li key={f.id} className="truncate" title={f.filename}>
                {f.filename}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

function CellList({
  cell,
  n,
  filter,
  onOpen,
}: {
  cell: string
  n: number
  filter: MapFilter
  onOpen: (bssid: string) => void
}) {
  const [offset, setOffset] = useState(0)
  const q = useQuery(cellQuery(cell, filter, offset))
  const p = usePalette()
  const total = q.data?.total ?? n
  return (
    <div className="flex min-h-0 flex-col">
      <div className="border-b border-line px-3 py-2">
        <h2 className="text-lg font-medium">
          <span className="num">{total}</span> réseau{total > 1 ? 'x' : ''} dans la cellule
        </h2>
        <p className="text-xs text-fg-dim">Les plus récemment vus d’abord.</p>
      </div>
      {q.isError && <p className="p-3 text-sm text-danger">{q.error.message}</p>}
      <ul className="min-h-0 overflow-y-auto">
        {q.data?.items.map((it) => (
          <li key={it.bssid}>
            <button
              type="button"
              onClick={() => onOpen(it.bssid)}
              className="grid w-full grid-cols-[0.625rem_1fr_auto] items-center gap-x-2 border-b border-line px-3 py-1.5 text-left hover:bg-raise focus-visible:bg-raise"
            >
              <Swatch
                color={isBluetooth(it.netType) ? p.unknown : levelColor(p, it.securityLevel)}
              />
              <span className="truncate text-sm">
                {it.ssid || (
                  <span className="text-fg-faint">
                    {TYPE_LABELS[it.netType] ?? it.netType},{' '}
                    {isBluetooth(it.netType) ? 'sans nom' : 'SSID masqué'}
                  </span>
                )}
              </span>
              <span className="num text-xs text-fg-dim">{it.bssid.toUpperCase()}</span>
            </button>
          </li>
        ))}
      </ul>
      {total > 50 && (
        <div className="flex items-center justify-between border-t border-line px-3 py-2 text-xs">
          <button
            type="button"
            className="btn h-7"
            disabled={offset === 0}
            onClick={() => setOffset(Math.max(0, offset - 50))}
          >
            Précédents
          </button>
          <span className="num text-fg-dim">
            {offset + 1}–{Math.min(total, offset + 50)} / {total}
          </span>
          <button
            type="button"
            className="btn h-7"
            disabled={offset + 50 >= total}
            onClick={() => setOffset(offset + 50)}
          >
            Suivants
          </button>
        </div>
      )}
    </div>
  )
}

/** Cellule d'un seul réseau (pixel source) : sa fiche directement. */
function SingleCell({
  cell,
  filter,
  onSelect,
  onOpen,
}: {
  cell: string
  filter: MapFilter
  onSelect: (bssid: string | null) => void
  onOpen: (bssid: string) => void
}) {
  const q = useQuery(cellQuery(cell, filter, 0))
  const bssid = q.data?.items[0]?.bssid
  useEffect(() => {
    if (bssid) onSelect(bssid)
  }, [bssid, onSelect])
  if (q.isError) return <p className="p-3 text-sm text-danger">{q.error.message}</p>
  if (!bssid) return <p className="p-3 text-sm text-fg-dim">Chargement…</p>
  return <NetworkCard bssid={bssid} onOpen={onOpen} />
}

type Props = {
  pick: MapPick
  filter: MapFilter
  onSelect: (bssid: string | null) => void
  onClose: () => void
}

/** Fiche réseau ou liste paginée d'une cellule, en surimpression à gauche de la carte. */
export function Inspector({ pick, filter, onSelect, onClose }: Props) {
  // Pile des fiches ouvertes depuis la sélection (réseau d'une cellule, parent, même appareil).
  const [opened, setOpened] = useState<string[]>([])
  const open = (b: string) => {
    setOpened((o) => [...o, b])
    onSelect(b)
  }
  const key = pick.kind === 'cell' ? pick.cell : pick.bssid
  const single = pick.kind === 'network' || pick.n === 1
  return (
    <section
      key={key}
      aria-label={single ? 'Fiche réseau' : 'Réseaux de la cellule'}
      className="pointer-events-auto relative flex max-h-full w-88 max-w-[calc(100vw-2rem)] flex-col border border-line-strong bg-panel"
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Fermer"
        className="absolute top-1.5 right-1.5 z-10 flex size-7 items-center justify-center text-fg-dim hover:bg-raise hover:text-fg"
      >
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
          <path d="M1 1l8 8M9 1l-8 8" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </button>
      <div className="flex min-h-0 flex-col overflow-y-auto">
        {opened.length > 0 ? (
          <NetworkCard
            key={opened.at(-1)}
            bssid={opened.at(-1) ?? ''}
            onOpen={open}
            onBack={() => {
              const rest = opened.slice(0, -1)
              setOpened(rest)
              onSelect(rest.at(-1) ?? (pick.kind === 'network' ? pick.bssid : null))
            }}
          />
        ) : pick.kind === 'network' ? (
          <NetworkCard bssid={pick.bssid} onOpen={open} />
        ) : pick.n === 1 ? (
          <SingleCell cell={pick.cell} filter={filter} onSelect={onSelect} onOpen={open} />
        ) : (
          <CellList cell={pick.cell} n={pick.n} filter={filter} onOpen={open} />
        )}
      </div>
    </section>
  )
}
