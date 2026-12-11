import {
  type Coloring,
  DEVICE_CLASS_INFO,
  DEVICE_CLASSES,
  ENCRYPTIONS,
  type Encryption,
  encryptionColors,
  type MapMeta,
  type MapState,
  type MapView,
  NET_GROUP_LABELS,
  NET_GROUPS,
  type NetGroup,
} from '@makemywd/shared'
import { Link } from '@tanstack/react-router'
import { useEffect, useId, useState } from 'react'
import { usePalette } from '../settings/palette.ts'
import { ColoringSelect } from './ColoringSelect.tsx'
import { DateRange } from './DateRange.tsx'
import { TermsField, ToggleGrid } from './FilterControls.tsx'
import type { Bounds } from './MapCanvas.tsx'

export type Filters = Pick<
  MapState,
  | 'ssid'
  | 'ssidRe'
  | 'bssid'
  | 'bssidRe'
  | 'from'
  | 'to'
  | 'types'
  | 'freenet'
  | 'commercial'
  | 'sec'
  | 'cls'
>

/** Libellés courts des chiffrements pour la grille de bascules. */
const ENCRYPTION_SHORT: Record<Encryption, [string, string?]> = {
  wpa3: ['WPA3', 'SAE/OWE'],
  'wpa2-ent': ['WPA2', 'Entreprise'],
  'wpa2-psk': ['WPA2', 'PSK'],
  wpa: ['WPA', 'TKIP'],
  wep: ['WEP'],
  open: ['Ouvert'],
  unknown: ['Inconnu'],
}
const ENCRYPTION_TITLE: Record<Encryption, string> = {
  wpa3: 'WPA3-SAE, OWE, WPA3-Enterprise',
  'wpa2-ent': 'WPA2-Enterprise (802.1X) ou transition WPA2/WPA3',
  'wpa2-psk': 'WPA2-PSK (clé partagée)',
  wpa: 'WPA ou TKIP',
  wep: 'WEP',
  open: 'Ouvert, sans chiffrement',
  unknown: 'Chiffrement inconnu',
}
export type Display = { coloring: Coloring; view: MapView; labels: boolean; roads: boolean }

type Props = {
  meta: MapMeta
  filters: Filters
  display: Display
  bounds: Bounds | null
  onApply: (f: Filters) => void
  onDisplay: (d: Partial<Display>) => void
  onFit: (b: Bounds) => void
  onSaveDefault: () => Promise<void>
}

const sameFilters = (a: Filters, b: Filters) =>
  JSON.stringify(normalize(a)) === JSON.stringify(normalize(b))
const terms = (t: readonly string[] | undefined) => {
  const out = (t ?? []).map((x) => x.trim()).filter((x) => x && x !== '-')
  return out.length ? [...new Set(out)] : undefined
}
function normalize(f: Filters): Filters {
  return {
    ssid: terms(f.ssid),
    ssidRe: f.ssidRe || undefined,
    bssid: terms(f.bssid),
    bssidRe: f.bssidRe || undefined,
    from: f.from,
    to: f.to,
    types: f.types && f.types.length < NET_GROUPS.length ? [...f.types].sort() : undefined,
    freenet: f.freenet || undefined,
    commercial: f.commercial || undefined,
    sec: f.sec && f.sec.length < ENCRYPTIONS.length ? [...f.sec] : undefined,
    cls: f.cls && f.cls.length < DEVICE_CLASSES.length ? [...f.cls] : undefined,
  }
}

const fmt = (n: number) => n.toFixed(4)

function Section({ children, label }: { children: React.ReactNode; label?: string }) {
  return (
    <section aria-label={label} className="flex flex-col gap-3 border-b border-line px-3 py-3">
      {children}
    </section>
  )
}

function Check({
  checked,
  onChange,
  children,
}: {
  checked: boolean
  onChange: (v: boolean) => void
  children: React.ReactNode
}) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-sm">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="size-3.5 appearance-none border border-line-strong bg-bg checked:border-accent checked:bg-accent focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-accent-fg"
      />
      {children}
    </label>
  )
}

/** Latitude / longitude min–max : suivent la vue, éditables (Entrée = cadrer). */
function BoundsForm({ bounds, onFit }: { bounds: Bounds | null; onFit: (b: Bounds) => void }) {
  const [draft, setDraft] = useState<Record<keyof Bounds, string> | null>(null)
  const id = useId()
  const shown = draft ?? {
    south: bounds ? fmt(bounds.south) : '',
    north: bounds ? fmt(bounds.north) : '',
    west: bounds ? fmt(bounds.west) : '',
    east: bounds ? fmt(bounds.east) : '',
  }
  const set = (k: keyof Bounds, v: string) => setDraft({ ...shown, [k]: v })
  const parsed = {
    south: Number(shown.south),
    north: Number(shown.north),
    west: Number(shown.west),
    east: Number(shown.east),
  }
  const valid =
    Object.values(shown).every((v) => v.trim() !== '' && Number.isFinite(Number(v))) &&
    parsed.south < parsed.north &&
    parsed.west < parsed.east &&
    Math.abs(parsed.south) <= 85 &&
    Math.abs(parsed.north) <= 85
  const input = (k: keyof Bounds, label: string) => (
    <input
      aria-label={label}
      inputMode="decimal"
      className="field num h-7 min-w-0 px-1.5 text-xs"
      value={shown[k]}
      onChange={(e) => set(k, e.target.value)}
      onBlur={() => !valid && setDraft(null)}
    />
  )
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (valid) {
          onFit(parsed)
          setDraft(null)
        }
      }}
      className="grid grid-cols-[4.5rem_1fr_auto_1fr] items-center gap-x-1.5 gap-y-1.5 text-sm"
      aria-describedby={`${id}-hint`}
    >
      <span>Latitude</span>
      {input('south', 'Latitude minimale')}
      <span className="text-xs text-fg-faint">à</span>
      {input('north', 'Latitude maximale')}
      <span>Longitude</span>
      {input('west', 'Longitude minimale')}
      <span className="text-xs text-fg-faint">à</span>
      {input('east', 'Longitude maximale')}
      <p id={`${id}-hint`} className="col-span-4 text-xs text-fg-faint">
        {draft
          ? valid
            ? 'Entrée pour cadrer la carte sur ces bornes.'
            : 'Bornes invalides.'
          : 'Suivent la vue.'}
      </p>
      <button type="submit" hidden />
    </form>
  )
}

export function SettingsPanel({
  meta,
  filters,
  display,
  bounds,
  onApply,
  onDisplay,
  onFit,
  onSaveDefault,
}: Props) {
  const [draft, setDraft] = useState<Filters>(filters)
  const [saved, setSaved] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const filtersKey = JSON.stringify(filters)
  // biome-ignore lint/correctness/useExhaustiveDependencies: resynchronise quand les filtres appliqués changent (URL).
  useEffect(() => setDraft(filters), [filtersKey])
  const [pending, setPending] = useState({ ssid: '', bssid: '' })
  const palette = usePalette()
  const encColors = encryptionColors(palette.security, palette.unknown)
  /** Brouillon + texte en cours de saisie (compté comme un terme à afficher). */
  const withPending = (): Filters => ({
    ...draft,
    ssid: pending.ssid.trim() ? [...(draft.ssid ?? []), pending.ssid.trim()] : draft.ssid,
    bssid: pending.bssid.trim() ? [...(draft.bssid ?? []), pending.bssid.trim()] : draft.bssid,
  })
  const dirty = !sameFilters(withPending(), filters)
  const types = draft.types ?? [...NET_GROUPS]

  function toggleType(g: NetGroup, on: boolean) {
    const next = on ? [...new Set([...types, g])] : types.filter((t) => t !== g)
    setDraft({ ...draft, types: NET_GROUPS.filter((t) => next.includes(t)) })
  }

  async function saveDefault() {
    setSaved('saving')
    try {
      await onSaveDefault()
      setSaved('saved')
    } catch {
      setSaved('error')
    }
  }

  return (
    <aside
      aria-label="Paramètres de la carte"
      className="relative flex w-76 shrink-0 flex-col overflow-y-auto border-l border-line bg-panel"
    >
      <Section label="Emprise">
        <BoundsForm bounds={bounds} onFit={onFit} />
      </Section>

      <form
        onSubmit={(e) => {
          e.preventDefault()
          const next = normalize(withPending())
          setPending({ ssid: '', bssid: '' })
          setDraft(next)
          onApply(next)
        }}
        aria-label="Filtres"
      >
        <Section>
          <TermsField
            kind="ssid"
            label="SSID"
            terms={draft.ssid ?? []}
            regex={Boolean(draft.ssidRe)}
            pending={pending.ssid}
            onPending={(v) => setPending({ ...pending, ssid: v })}
            onTerms={(t) => setDraft({ ...draft, ssid: t })}
            onRegex={(on) => setDraft({ ...draft, ssidRe: on })}
            placeholder="SFR*, Freebox?1…"
          />
          <TermsField
            kind="bssid"
            label="BSSID"
            terms={draft.bssid ?? []}
            regex={Boolean(draft.bssidRe)}
            pending={pending.bssid}
            onPending={(v) => setPending({ ...pending, bssid: v })}
            onTerms={(t) => setDraft({ ...draft, bssid: t })}
            onRegex={(on) => setDraft({ ...draft, bssidRe: on })}
            placeholder="00:25:DF, *:01…"
          />
          <p className="text-xs text-fg-faint">
            <span className="num">*</span> : n’importe quels caractères,{' '}
            <span className="num">?</span> : un caractère. Bouton <span className="num">*</span> :
            expressions régulières.{' '}
            <Link to="/help" hash="regex" className="text-accent-fg hover:underline">
              Aide
            </Link>
          </p>
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1.5 text-sm">Plage de dates</legend>
            {meta.dateMin && meta.dateMax ? (
              <DateRange
                min={meta.dateMin}
                max={meta.dateMax}
                from={draft.from}
                to={draft.to}
                onChange={(from, to) => setDraft({ ...draft, from, to })}
              />
            ) : (
              <p className="text-xs text-fg-faint">Aucune observation.</p>
            )}
          </fieldset>
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1.5 text-sm">Type</legend>
            <div className="flex gap-4">
              {NET_GROUPS.map((g) => (
                <Check key={g} checked={types.includes(g)} onChange={(v) => toggleType(g, v)}>
                  {NET_GROUP_LABELS[g]}
                </Check>
              ))}
            </div>
          </fieldset>
          <ToggleGrid
            legend="Chiffrement Wi-Fi"
            rows={2}
            items={ENCRYPTIONS.map((e) => ({
              key: e,
              label: ENCRYPTION_SHORT[e][0],
              sub: ENCRYPTION_SHORT[e][1],
              title: ENCRYPTION_TITLE[e],
              color: encColors[e],
            }))}
            value={draft.sec}
            onChange={(sec) => setDraft({ ...draft, sec })}
          />
          <ToggleGrid
            legend="Nature probable"
            cols={2}
            items={DEVICE_CLASSES.map((c) => ({
              key: c,
              label: DEVICE_CLASS_INFO[c].label,
              title: DEVICE_CLASS_INFO[c].description,
            }))}
            value={draft.cls}
            onChange={(cls) => setDraft({ ...draft, cls })}
          />
          <div className="flex flex-col gap-1.5">
            <Check checked={!!draft.freenet} onChange={(v) => setDraft({ ...draft, freenet: v })}>
              Possible FreeNet
            </Check>
            <Check
              checked={!!draft.commercial}
              onChange={(v) => setDraft({ ...draft, commercial: v })}
            >
              Possible réseau commercial
            </Check>
          </div>
          <div className="flex gap-2">
            <button
              type="submit"
              className={`btn ${dirty ? 'btn-primary' : ''}`}
              disabled={types.length === 0}
            >
              Filtrer
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                const empty: Filters = {}
                setDraft(empty)
                setPending({ ssid: '', bssid: '' })
                onApply(empty)
              }}
            >
              Effacer les filtres
            </button>
          </div>
          {types.length === 0 && <p className="text-xs text-danger">Choisis au moins un type.</p>}
        </Section>
      </form>

      <Section label="Affichage">
        <div className="flex flex-col gap-1.5">
          <span className="text-sm">Coloration</span>
          <ColoringSelect
            value={display.coloring}
            onChange={(coloring) => onDisplay({ coloring })}
          />
        </div>
        <Check checked={!display.labels} onChange={(v) => onDisplay({ labels: !v })}>
          Masquer les SSID
        </Check>
        <Check checked={!display.roads} onChange={(v) => onDisplay({ roads: !v })}>
          Masquer les routes
        </Check>
        <fieldset className="flex items-center gap-3">
          <legend className="sr-only">Fond de carte</legend>
          <span aria-hidden className="text-sm">
            Fond
          </span>
          <div className="flex">
            {(['nightvision', 'standard'] as const).map((v) => (
              <label
                key={v}
                className="cursor-pointer border border-line-strong px-2.5 py-1 text-sm text-fg-dim not-first:border-l-0 has-checked:border-accent has-checked:bg-raise has-checked:text-fg has-focus-visible:outline-1 has-focus-visible:outline-accent-fg"
              >
                <input
                  type="radio"
                  name="view"
                  value={v}
                  checked={display.view === v}
                  onChange={() => onDisplay({ view: v })}
                  className="sr-only"
                />
                {v === 'nightvision' ? 'Nightvision' : 'Standard'}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="flex items-center gap-2">
          <button type="button" className="btn" onClick={saveDefault} disabled={saved === 'saving'}>
            Enregistrer par défaut
          </button>
          <span role="status" className="text-xs text-fg-dim">
            {saved === 'saved' && 'Enregistré.'}
            {saved === 'error' && <span className="text-danger">Échec de l’enregistrement.</span>}
          </span>
        </div>
      </Section>

      <section aria-label="Aide" className="flex flex-col gap-1 px-3 py-3 text-xs text-fg-dim">
        <p>
          Chaque pixel regroupe les réseaux de sa cellule ; en zoomant, les cellules s’affinent
          jusqu’au réseau seul. Densité : nombre de scans, du violet (peu) au jaune (beaucoup).
        </p>
        <p>Zoom {meta.individualZoom} et plus : SSID affichés, clic pour la fiche.</p>
        <p>
          Zoom 16 et plus : un carré par réseau, tous de même taille. Si la case de sa position est
          déjà prise, le réseau va sur la case libre la plus proche ; chaque zoom de plus divise les
          cases par deux.
        </p>
        <p>
          QoS : qualité de l’estimation de position, de 0 à 7, selon le nombre d’observations, de
          sessions, de jours et la répartition autour du réseau.
        </p>
        <p>Possible FreeNet : réseau ouvert hors hotspots commerciaux connus.</p>
        <p>
          Chiffrement : seuls les réseaux Wi-Fi sont filtrés (BLE et cellules passent). Nature
          probable : déduite du SSID, du constructeur et des réseaux voisins du même appareil.
        </p>
      </section>
    </aside>
  )
}
