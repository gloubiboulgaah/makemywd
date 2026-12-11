import {
  MAX_TERM_LENGTH,
  MAX_TERMS,
  regexError,
  splitTerms,
  type TermKind,
  termPattern,
} from '@makemywd/shared'
import { useId, useState } from 'react'

/** Bouton bascule : bleu activé, bleu marine désactivé (ADR-037). */
export function Toggle({
  on,
  onChange,
  label,
  className = '',
  children,
}: {
  on: boolean
  onChange: (on: boolean) => void
  label?: string
  className?: string
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={label}
      title={label}
      onClick={() => onChange(!on)}
      className={`flex items-center justify-center border text-xs aria-pressed:border-toggle-on aria-pressed:bg-toggle-on aria-pressed:text-toggle-on-fg not-aria-pressed:border-line-strong not-aria-pressed:bg-toggle-off not-aria-pressed:text-fg-dim hover:not-aria-pressed:text-fg ${className}`}
    >
      {children}
    </button>
  )
}

/** Petite case de couleur de données (légende d'une bascule). */
function Dot({ color }: { color: string }) {
  return <span aria-hidden className="size-2 shrink-0" style={{ background: color }} />
}

/**
 * Grille de bascules : `rows` lignes, autant de colonnes qu'il faut (remplissage par colonne).
 * `value` absent = tout activé.
 */
export function ToggleGrid<K extends string>({
  legend,
  items,
  value,
  onChange,
  rows,
  cols,
}: {
  legend: string
  items: readonly { key: K; label: string; sub?: string; title?: string; color?: string }[]
  value: readonly K[] | undefined
  onChange: (v: K[] | undefined) => void
  rows?: number
  cols?: number
}) {
  const active = value ?? items.map((i) => i.key)
  const all = active.length === items.length
  const set = (k: K, on: boolean) => {
    const next = items.map((i) => i.key).filter((x) => (x === k ? on : active.includes(x)))
    onChange(next.length === items.length ? undefined : next)
  }
  const layout = rows
    ? {
        gridTemplateRows: `repeat(${rows}, auto)`,
        gridTemplateColumns: `repeat(${Math.ceil(items.length / rows)}, minmax(0, 1fr))`,
        gridAutoFlow: 'column' as const,
      }
    : { gridTemplateColumns: `repeat(${cols ?? 2}, minmax(0, 1fr))` }
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 flex w-full items-center justify-between text-sm">
        {legend}
        <button
          type="button"
          className="text-xs text-accent-fg hover:underline"
          onClick={() => onChange(all ? [] : undefined)}
        >
          {all ? 'Aucun' : 'Tous'}
        </button>
      </legend>
      <div className="grid gap-px" style={layout}>
        {items.map((i) => (
          <Toggle
            key={i.key}
            on={active.includes(i.key)}
            onChange={(on) => set(i.key, on)}
            label={i.title ?? i.label}
            className={`${i.sub ? 'h-9' : 'h-7'} min-w-0 justify-start gap-1 px-1`}
          >
            {i.color && <Dot color={i.color} />}
            <span className="flex min-w-0 flex-col items-start leading-tight">
              <span className="truncate">{i.label}</span>
              {i.sub && <span className="truncate text-[11px] opacity-80">{i.sub}</span>}
            </span>
          </Toggle>
        ))}
      </div>
    </fieldset>
  )
}

/**
 * Recherche à plusieurs termes : bascule « * » (expressions régulières), champ, « + » (afficher),
 * « − » (exclure). Les termes s'affichent en étiquettes supprimables sous le champ (ADR-037).
 */
export function TermsField({
  kind,
  label,
  terms,
  regex,
  pending,
  onPending,
  onTerms,
  onRegex,
  placeholder,
}: {
  kind: TermKind
  label: string
  terms: readonly string[]
  regex: boolean
  pending: string
  onPending: (s: string) => void
  onTerms: (t: string[]) => void
  onRegex: (on: boolean) => void
  placeholder: string
}) {
  const id = useId()
  const [error, setError] = useState<string | null>(null)
  const text = pending.trim()
  const full = terms.length >= MAX_TERMS
  const check = (t: string) => regexError(termPattern(t, { kind, regex }))

  function add(exclude: boolean) {
    const t = text.replace(/^-+\s*/, '')
    if (!t || full) return
    const err = check(t)
    if (err) {
      setError(err)
      return
    }
    const term = exclude || text.startsWith('-') ? `-${t}` : t
    if (!terms.includes(term)) onTerms([...terms, term])
    onPending('')
    setError(null)
  }

  const { exclude } = splitTerms(terms)
  return (
    <div className="flex flex-col gap-1">
      <div className="grid grid-cols-[3rem_1.75rem_1fr_1.75rem_1.75rem] items-center gap-x-1">
        <label htmlFor={id} className="text-sm">
          {label}
        </label>
        <Toggle
          on={regex}
          onChange={(on) => {
            onRegex(on)
            setError(null)
          }}
          label={`Expressions régulières pour ${label}`}
          className="num h-7 text-sm"
        >
          *
        </Toggle>
        <input
          id={id}
          className={`field h-7 min-w-0 text-sm ${kind === 'bssid' ? 'num' : ''} ${error ? 'border-danger' : ''}`}
          value={pending}
          placeholder={regex ? 'expression régulière' : placeholder}
          maxLength={MAX_TERM_LENGTH + 1}
          aria-invalid={Boolean(error)}
          aria-describedby={`${id}-help`}
          onChange={(e) => {
            onPending(e.target.value)
            setError(null)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              add(false)
            }
          }}
        />
        <button
          type="button"
          className="btn h-7 px-0"
          aria-label={`Ajouter ${label} à afficher`}
          title="Afficher aussi ce terme"
          disabled={!text || full}
          onClick={() => add(false)}
        >
          +
        </button>
        <button
          type="button"
          className="btn h-7 px-0"
          aria-label={`Exclure ${label}`}
          title="Cacher ce terme"
          disabled={!text || full}
          onClick={() => add(true)}
        >
          −
        </button>
      </div>
      <p id={`${id}-help`} className={`text-xs ${error ? 'text-danger' : 'sr-only'}`}>
        {error
          ? `Expression invalide : ${error}`
          : 'Entrée ou + : afficher ; − : cacher. Plusieurs termes : l’un d’eux suffit.'}
      </p>
      {terms.length > 0 && (
        <ul aria-label={`Termes ${label}`} className="flex flex-wrap gap-1">
          {terms.map((t) => {
            const out = t.startsWith('-')
            return (
              <li
                key={t}
                className={`flex h-6 items-center border text-xs ${out ? 'border-danger text-danger' : 'border-line-strong text-fg'}`}
              >
                <span className={`num px-1.5 ${kind === 'bssid' ? '' : 'font-sans'}`}>
                  {out ? `−${t.slice(1)}` : t}
                </span>
                <button
                  type="button"
                  aria-label={`Retirer ${t}`}
                  className="flex h-full w-5 items-center justify-center border-l border-inherit text-fg-dim hover:bg-raise hover:text-fg"
                  onClick={() => onTerms(terms.filter((x) => x !== t))}
                >
                  ×
                </button>
              </li>
            )
          })}
        </ul>
      )}
      {exclude.length > 0 && terms.length === exclude.length && (
        <p className="text-xs text-fg-faint">Tous les réseaux sauf les termes exclus.</p>
      )}
    </div>
  )
}
