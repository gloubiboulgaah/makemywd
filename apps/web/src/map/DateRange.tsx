import { Slider } from 'radix-ui'

const DAY = 86_400_000
const toDay = (iso: string) => Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY)
const toIso = (day: number) => new Date(day * DAY).toISOString().slice(0, 10)

type Props = {
  min: string
  max: string
  from: string | undefined
  to: string | undefined
  onChange: (from: string | undefined, to: string | undefined) => void
}

/** Plage de dates : deux curseurs de la première à la dernière observation. Aux bornes = pas de filtre. */
export function DateRange({ min, max, from, to, onChange }: Props) {
  const lo = toDay(min)
  const hi = Math.max(toDay(max), lo + 1)
  const clamp = (d: number) => Math.min(hi, Math.max(lo, d))
  const value = [clamp(from ? toDay(from) : lo), clamp(to ? toDay(to) : hi)]
  return (
    <div className="flex flex-col gap-2">
      <div className="num flex justify-between text-xs text-fg">
        <span>{toIso(value[0] ?? lo)}</span>
        <span>{toIso(value[1] ?? hi)}</span>
      </div>
      <Slider.Root
        min={lo}
        max={hi}
        step={1}
        minStepsBetweenThumbs={0}
        value={value}
        onValueChange={([a = lo, b = hi]) =>
          onChange(a > lo ? toIso(a) : undefined, b < hi ? toIso(b) : undefined)
        }
        className="relative flex h-5 touch-none items-center select-none"
      >
        <Slider.Track className="relative h-1 grow bg-line-strong">
          <Slider.Range className="absolute h-full bg-accent" />
        </Slider.Track>
        {['Date de début', 'Date de fin'].map((label) => (
          <Slider.Thumb
            key={label}
            aria-label={label}
            className="block size-3.5 border border-accent-fg bg-bg hover:bg-accent focus-visible:bg-accent focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-accent-fg"
          />
        ))}
      </Slider.Root>
    </div>
  )
}
