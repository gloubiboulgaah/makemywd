import {
  type Coloring,
  type MapMeta,
  type MapState,
  type MapView,
  NET_GROUP_LABELS,
  NET_GROUPS,
  type NetGroup,
} from '@makemywd/shared'
import { useEffect, useId, useState } from 'react'
import { ColoringSelect } from './ColoringSelect.tsx'
import { DateRange } from './DateRange.tsx'
import type { Bounds } from './MapCanvas.tsx'

export type Filters = Pick<
  MapState,
  'ssid' | 'bssid' | 'from' | 'to' | 'types' | 'freenet' | 'commercial'
>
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
function normalize(f: Filters) {
  return {
    ssid: f.ssid?.trim() || undefined,
    bssid: f.bssid?.trim() || undefined,
    from: f.from,
    to: f.to,
    types: f.types && f.types.length < NET_GROUPS.length ? [...f.types].sort() : undefined,
    freenet: f.freenet || undefined,
    commercial: f.commercial || undefined,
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
  const dirty = !sameFilters(draft, filters)
  const types = draft.types ?? [...NET_GROUPS]
  const ids = { ssid: useId(), bssid: useId() }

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
      className="flex w-76 shrink-0 flex-col overflow-y-auto border-l border-line bg-panel"
    >
      <Section label="Emprise">
        <BoundsForm bounds={bounds} onFit={onFit} />
      </Section>

      <form
        onSubmit={(e) => {
          e.preventDefault()
          onApply(normalize(draft))
        }}
        aria-label="Filtres"
      >
        <Section>
          <div className="grid grid-cols-[4.5rem_1fr] items-center gap-x-1.5 gap-y-2 text-sm">
            <label htmlFor={ids.ssid}>SSID</label>
            <input
              id={ids.ssid}
              className="field h-7 text-sm"
              value={draft.ssid ?? ''}
              placeholder="contient…"
              maxLength={64}
              onChange={(e) => setDraft({ ...draft, ssid: e.target.value })}
            />
            <label htmlFor={ids.bssid}>BSSID</label>
            <input
              id={ids.bssid}
              className="field num h-7 text-sm"
              value={draft.bssid ?? ''}
              placeholder="00:25:DF"
              maxLength={32}
              pattern="[0-9A-Za-z:._\-]*"
              title="Préfixe d’adresse MAC ou d’identifiant de cellule"
              onChange={(e) => setDraft({ ...draft, bssid: e.target.value })}
            />
          </div>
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
      </section>
    </aside>
  )
}
