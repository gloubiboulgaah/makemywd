import { COLORING_INFO, COLORINGS, type Coloring, paletteRamp } from '@makemywd/shared'
import { Select } from 'radix-ui'
import { cspNonce } from '../csp.ts'
import { usePalette } from '../settings/palette.ts'

/** Barre du dégradé (couleurs de données, depuis packages/shared). */
export function Ramp({
  colors,
  className = 'h-2 w-24',
}: {
  colors: readonly string[]
  className?: string
}) {
  return (
    <span
      aria-hidden
      className={`block shrink-0 ${className}`}
      style={{ backgroundImage: `linear-gradient(to right, ${colors.join(', ')})` }}
    />
  )
}

function Option({ c }: { c: Coloring }) {
  const info = COLORING_INFO[c]
  const palette = usePalette()
  return (
    <span className="flex min-w-0 flex-col gap-1 text-left">
      <span className="flex items-center gap-2">
        <Ramp colors={paletteRamp(palette, c)} />
        <span className="font-medium text-fg">{info.label}</span>
      </span>
      <span className="text-xs text-fg-dim">{info.description}</span>
    </span>
  )
}

export function ColoringSelect({
  value,
  onChange,
}: {
  value: Coloring
  onChange: (c: Coloring) => void
}) {
  return (
    <Select.Root value={value} onValueChange={(v) => onChange(v as Coloring)}>
      <Select.Trigger
        aria-label="Coloration"
        className="flex w-full items-center justify-between gap-2 border border-line-strong bg-bg px-2 py-2 hover:border-accent focus-visible:border-accent focus-visible:outline-none data-[state=open]:border-accent"
      >
        <Select.Value>
          <Option c={value} />
        </Select.Value>
        <Select.Icon className="text-fg-dim">
          <svg width="10" height="6" viewBox="0 0 10 6" aria-hidden>
            <path d="M0 0h10L5 6z" fill="currentColor" />
          </svg>
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Content
          position="popper"
          sideOffset={-1}
          className="z-50 w-(--radix-select-trigger-width) border border-accent bg-panel"
        >
          <Select.Viewport nonce={cspNonce}>
            {COLORINGS.map((c) => (
              <Select.Item
                key={c}
                value={c}
                className="cursor-pointer border-b border-line px-2 py-2 outline-none last:border-b-0 data-[highlighted]:bg-raise data-[state=checked]:shadow-[inset_2px_0_0_var(--color-accent)]"
              >
                <Select.ItemText>
                  <Option c={c} />
                </Select.ItemText>
              </Select.Item>
            ))}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  )
}
