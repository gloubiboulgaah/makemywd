import {
  CHANNEL_BANDS,
  DEFAULT_PALETTE,
  ENCRYPTION_LABELS,
  ENCRYPTIONS,
  type Palette,
  type PaletteOverride,
  ROBUSTNESS_LABELS,
} from '@makemywd/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useState } from 'react'
import { Ramp } from '../map/ColoringSelect.tsx'
import { paletteQuery, savePalette, usePalette } from '../settings/palette.ts'

// Paramètres (ADR-041) : couleurs des colorations de la carte, des routes et des statistiques.

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** Seules les couleurs différentes des valeurs par défaut sont enregistrées. */
function overrideOf(p: Palette): PaletteOverride {
  const o: PaletteOverride = {}
  const d = DEFAULT_PALETTE
  for (const k of ['density', 'networks', 'signal', 'qos', 'channel', 'security'] as const)
    if (!same(p[k], d[k])) Object.assign(o, { [k]: p[k] })
  if (p.unknown !== d.unknown) o.unknown = p.unknown
  const roads = Object.fromEntries(
    (['nightvision', 'standard'] as const)
      .filter((v) => p.roads[v] !== d.roads[v])
      .map((v) => [v, p.roads[v]]),
  )
  if (Object.keys(roads).length) o.roads = roads
  const stats = Object.fromEntries(
    Object.entries(p.stats).filter(([k, v]) => !same(v, d.stats[k as keyof Palette['stats']])),
  )
  if (Object.keys(stats).length) o.stats = stats
  return o
}

function ColorInput({
  label,
  value,
  onChange,
}: {
  label: string
  value: string
  onChange: (c: string) => void
}) {
  const id = useId()
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  return (
    <div className="grid grid-cols-[1fr_auto_5.5rem] items-center gap-2 text-sm">
      <label htmlFor={id} className="truncate" title={label}>
        {label}
      </label>
      <input
        id={id}
        type="color"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-7 w-10 cursor-pointer border border-line-strong bg-bg p-0.5"
      />
      <input
        aria-label={`${label} (hexadécimal)`}
        className="field num h-7 px-1.5 text-xs"
        value={text}
        maxLength={7}
        onChange={(e) => {
          setText(e.target.value)
          if (/^#[0-9a-fA-F]{6}$/.test(e.target.value)) onChange(e.target.value.toLowerCase())
        }}
        onBlur={() => setText(value)}
      />
    </div>
  )
}

function Group({
  title,
  ramp,
  onReset,
  changed,
  children,
}: {
  title: string
  ramp?: string[]
  onReset: () => void
  changed: boolean
  children: React.ReactNode
}) {
  return (
    <section aria-label={title} className="flex flex-col gap-2 border border-line bg-panel p-3">
      <header className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium">{title}</h2>
        <button
          type="button"
          className="text-xs text-accent-fg hover:underline disabled:text-fg-faint disabled:no-underline"
          disabled={!changed}
          onClick={onReset}
        >
          Valeurs d’origine
        </button>
      </header>
      {ramp && <Ramp colors={ramp} className="h-2.5 w-full" />}
      <div className="flex flex-col gap-1.5">{children}</div>
    </section>
  )
}

/** Liste de couleurs (paliers d'un dégradé, niveaux, catégories). */
function List({
  labels,
  values,
  onChange,
}: {
  labels: readonly string[]
  values: readonly string[]
  onChange: (v: string[]) => void
}) {
  return (
    <>
      {values.map((c, i) => (
        <ColorInput
          key={labels[i] ?? i}
          label={labels[i] ?? `Couleur ${i + 1}`}
          value={c}
          onChange={(x) => onChange(values.map((y, j) => (j === i ? x : y)))}
        />
      ))}
    </>
  )
}

const STEPS = (n: number, from: string, to: string) =>
  Array.from({ length: n }, (_, i) =>
    i === 0 ? from : i === n - 1 ? to : `Palier ${i + 1}`,
  ) as string[]

export function SettingsPage() {
  const saved = usePalette()
  const [p, setP] = useState<Palette>(saved)
  const queryClient = useQueryClient()
  useEffect(() => setP(saved), [saved])
  const save = useMutation({
    mutationFn: (o: PaletteOverride) => savePalette(o),
    onSuccess: (next) => queryClient.setQueryData(paletteQuery.queryKey, next),
  })
  const dirty = !same(p, saved)
  const set = (patch: Partial<Palette>) => setP({ ...p, ...patch })
  const d = DEFAULT_PALETTE
  const ch = (a: unknown, b: unknown) => !same(a, b)

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-3 border-b border-line bg-panel px-3 py-2">
        <h1 className="text-lg font-medium">Paramètres</h1>
        <p className="text-xs text-fg-dim">
          Couleurs des colorations de la carte, des routes et des statistiques.
        </p>
        <div className="ml-auto flex items-center gap-2">
          <span role="status" className="text-xs text-fg-dim">
            {save.isError && <span className="text-danger">{save.error.message}</span>}
            {save.isSuccess && !dirty && 'Enregistré.'}
          </span>
          <button
            type="button"
            className="btn"
            disabled={same(p, d)}
            onClick={() => setP(DEFAULT_PALETTE)}
          >
            Tout réinitialiser
          </button>
          <button type="button" className="btn" disabled={!dirty} onClick={() => setP(saved)}>
            Annuler
          </button>
          <button
            type="button"
            className={`btn ${dirty ? 'btn-primary' : ''}`}
            disabled={!dirty || save.isPending}
            onClick={() => save.mutate(overrideOf(p))}
          >
            Enregistrer
          </button>
        </div>
      </div>

      <div className="grid gap-3 p-3 md:grid-cols-2 xl:grid-cols-3">
        <Group
          title="Densité de scans"
          ramp={p.density}
          changed={ch(p.density, d.density)}
          onReset={() => set({ density: d.density })}
        >
          <List
            labels={STEPS(p.density.length, 'Peu scanné', 'Très scanné')}
            values={p.density}
            onChange={(density) => set({ density })}
          />
        </Group>
        <Group
          title="Densité de réseaux"
          ramp={p.networks}
          changed={ch(p.networks, d.networks)}
          onReset={() => set({ networks: d.networks })}
        >
          <List
            labels={STEPS(p.networks.length, 'Épars', 'Dense')}
            values={p.networks}
            onChange={(networks) => set({ networks })}
          />
        </Group>
        <Group
          title="Signal"
          ramp={p.signal}
          changed={ch(p.signal, d.signal)}
          onReset={() => set({ signal: d.signal })}
        >
          <List
            labels={['−95 dBm', '−80 dBm', '−65 dBm', '−45 dBm']}
            values={p.signal}
            onChange={(signal) => set({ signal })}
          />
        </Group>
        <Group
          title="QoS (qualité de l’estimation)"
          ramp={p.qos}
          changed={ch(p.qos, d.qos)}
          onReset={() => set({ qos: d.qos })}
        >
          <List
            labels={STEPS(p.qos.length, 'QoS 0', 'QoS 7')}
            values={p.qos}
            onChange={(qos) => set({ qos })}
          />
        </Group>
        <Group
          title="Canal, par bande"
          ramp={p.channel.flat()}
          changed={ch(p.channel, d.channel)}
          onReset={() => set({ channel: d.channel })}
        >
          {CHANNEL_BANDS.map((b, i) => (
            <List
              key={b.label}
              labels={[`${b.label}, premier canal`, `${b.label}, dernier canal`]}
              values={p.channel[i] ?? ['#000000', '#000000']}
              onChange={([a = '#000000', z = '#000000']) =>
                set({ channel: p.channel.map((x, j) => (j === i ? [a, z] : x)) })
              }
            />
          ))}
        </Group>
        <Group
          title="Sécurité et robustesse"
          ramp={p.security}
          changed={ch(p.security, d.security) || p.unknown !== d.unknown}
          onReset={() => set({ security: d.security, unknown: d.unknown })}
        >
          <List
            labels={ROBUSTNESS_LABELS.map((l, i) => `${i} · ${l}`)}
            values={p.security}
            onChange={(security) => set({ security })}
          />
          <ColorInput
            label="Inconnu, sans canal"
            value={p.unknown}
            onChange={(unknown) => set({ unknown })}
          />
          <p className="text-xs text-fg-dim">
            Mêmes couleurs pour la coloration Robustesse de la carte et les chiffrements des
            statistiques ({ENCRYPTIONS.map((e) => ENCRYPTION_LABELS[e]).join(', ')}).
          </p>
        </Group>
        <Group
          title="Routes"
          changed={ch(p.roads, d.roads)}
          onReset={() => set({ roads: d.roads })}
        >
          <ColorInput
            label="Fond Nightvision"
            value={p.roads.nightvision}
            onChange={(nightvision) => set({ roads: { ...p.roads, nightvision } })}
          />
          <ColorInput
            label="Fond Standard"
            value={p.roads.standard}
            onChange={(standard) => set({ roads: { ...p.roads, standard } })}
          />
          <p className="text-xs text-fg-dim">
            Couleur des autoroutes ; les autres routes en sont des nuances, plus proches du fond.
          </p>
        </Group>
        <Group
          title="Statistiques"
          ramp={p.stats.categorical}
          changed={ch(p.stats, d.stats)}
          onReset={() => set({ stats: d.stats })}
        >
          <ColorInput
            label="Nouveaux réseaux (barres)"
            value={p.stats.daily}
            onChange={(daily) => set({ stats: { ...p.stats, daily } })}
          />
          <ColorInput
            label="Total cumulé (courbe)"
            value={p.stats.total}
            onChange={(total) => set({ stats: { ...p.stats, total } })}
          />
          <ColorInput
            label="Barres de classement"
            value={p.stats.bar}
            onChange={(bar) => set({ stats: { ...p.stats, bar } })}
          />
          <List
            labels={p.stats.categorical.map((_, i) => `Catégorie ${i + 1}`)}
            values={p.stats.categorical}
            onChange={(categorical) => set({ stats: { ...p.stats, categorical } })}
          />
          <ColorInput
            label="Autres"
            value={p.stats.other}
            onChange={(other) => set({ stats: { ...p.stats, other } })}
          />
          <ColorInput
            label="Adresse MAC universelle"
            value={p.stats.macUniversal}
            onChange={(macUniversal) => set({ stats: { ...p.stats, macUniversal } })}
          />
          <ColorInput
            label="Adresse MAC locale"
            value={p.stats.macLocal}
            onChange={(macLocal) => set({ stats: { ...p.stats, macLocal } })}
          />
        </Group>
      </div>
    </div>
  )
}
