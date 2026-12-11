import { useEffect, useRef } from 'react'
import { type CursorState, FRAME_MS, framePath, pixelPaths, REST } from './cursor.ts'
import { CURSOR_SIZE, CURSOR_TOP, FRAMES } from './frames.ts'

// Une couleur de grille = un token : 'a' → fill-cursor-a (--color-cursor-a), etc.
const FILL: Record<string, string> = { a: 'fill-cursor-a', b: 'fill-cursor-b' }
const KEYS = Object.keys(FILL)
const PATHS = FRAMES.map((rows) => pixelPaths(rows, CURSOR_TOP))
const HOT = (CURSOR_SIZE - 1) / 2
/** Taille d'affichage : 2 px CSS par pixel du dessin. */
const SCALE = 2
// Décalage de la souris dans l'image : au milieu du pixel central agrandi.
const OFFSET = Math.floor((HOT + 0.5) * SCALE)

const TYPE =
  'input:not([type]), input[type=text], input[type=search], input[type=email], input[type=password], input[type=number], input[type=url], input[type=tel], input[type=date], input[type=time], input[type=datetime-local], input[type=month], input[type=week], textarea, [contenteditable=""], [contenteditable=true]'
const HOVER =
  'a[href], button, select, summary, input, label:has(> input), [role=button], [role=link], [role=tab], [role=option], [role=menuitem], [role=menuitemradio], [role=menuitemcheckbox], [role=checkbox], [role=radio], [role=switch], [role=slider], [role=combobox]'
const DISABLED = ':disabled, [aria-disabled=true], [data-disabled]'

/** État voulu sous ce nœud ; `data-cursor` (posé par la carte sur un réseau) l'emporte. */
function stateAt(target: EventTarget | null): CursorState {
  if (!(target instanceof Element)) return 'pointer'
  const hint = target.closest('[data-cursor]')?.getAttribute('data-cursor')
  if (hint === 'hover' || hint === 'type') return hint
  const typing = target.closest(TYPE)
  if (typing && !typing.matches(DISABLED)) return 'type'
  const hover = target.closest(HOVER)
  return hover && !hover.matches(DISABLED) ? 'hover' : 'pointer'
}

/**
 * Curseur dessiné, à la place du curseur système (souris seulement) : une image de 31 pixels, 2 px CSS
 * chacun, qui suit la souris, le point visé au pixel central. Survol d'un élément cliquable ou d'un
 * réseau → viseur ; clic dessus → clic ; bouton maintenu ailleurs, ou glissé de plus de 4 px →
 * maintien ; champ de texte → saisie. Les transitions jouent les frames intermédiaires (`framePath`).
 */
export function Cursor() {
  const svg = useRef<SVGSVGElement>(null)

  useEffect(() => {
    const el = svg.current
    if (!el || !matchMedia('(hover: hover) and (pointer: fine)').matches) return
    const paths = KEYS.map((k) => el.querySelector<SVGPathElement>(`[data-key="${k}"]`))
    const still = matchMedia('(prefers-reduced-motion: reduce)')

    let shown = REST.pointer
    let goal = REST.pointer
    let queue: number[] = []
    let timer = 0
    let press: { x: number; y: number; mode: CursorState } | null = null

    const draw = (frame: number) => {
      shown = frame
      for (const [i, p] of paths.entries())
        p?.setAttribute('d', PATHS[frame - 1]?.get(KEYS[i] as string) ?? '')
    }
    const step = () => {
      timer = 0
      const next = queue.shift()
      if (next === undefined) return
      draw(next)
      if (queue.length) timer = window.setTimeout(step, FRAME_MS)
    }
    const go = (state: CursorState) => {
      const target = REST[state]
      if (target === goal) return
      goal = target
      window.clearTimeout(timer)
      queue = still.matches ? [target] : framePath(shown, target).slice(1)
      step()
    }

    const onMove = (e: MouseEvent) => {
      el.style.transform = `translate3d(${e.clientX - OFFSET}px, ${e.clientY - OFFSET}px, 0)`
      el.style.visibility = 'visible'
      if (!press) {
        go(stateAt(e.target))
        return
      }
      if (press.mode === 'click' && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 4)
        press.mode = 'hold'
      go(press.mode)
    }
    const onDown = (e: MouseEvent) => {
      if (e.button !== 0) return
      const s = stateAt(e.target)
      press = {
        x: e.clientX,
        y: e.clientY,
        mode: s === 'hover' ? 'click' : s === 'type' ? 'type' : 'hold',
      }
      go(press.mode)
    }
    const onUp = (e: MouseEvent) => {
      if (e.button !== 0) return
      press = null
      go(stateAt(e.target))
    }
    const onLeave = () => {
      el.style.visibility = 'hidden'
    }
    const onBlur = () => {
      press = null
      go('pointer')
    }

    draw(shown)
    const root = document.documentElement
    root.classList.add('drawn-cursor')
    // Capture : vu même si un composant arrête la propagation ; mousemove après les écouteurs de la
    // carte, qui posent `data-cursor` sur le réseau survolé.
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mousedown', onDown, true)
    document.addEventListener('mouseup', onUp, true)
    root.addEventListener('mouseleave', onLeave)
    window.addEventListener('blur', onBlur)
    return () => {
      window.clearTimeout(timer)
      root.classList.remove('drawn-cursor')
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mousedown', onDown, true)
      document.removeEventListener('mouseup', onUp, true)
      root.removeEventListener('mouseleave', onLeave)
      window.removeEventListener('blur', onBlur)
    }
  }, [])

  return (
    <svg
      ref={svg}
      aria-hidden
      width={CURSOR_SIZE * SCALE}
      height={CURSOR_SIZE * SCALE}
      viewBox={`0 0 ${CURSOR_SIZE} ${CURSOR_SIZE}`}
      shapeRendering="crispEdges"
      className="pointer-events-none invisible fixed top-0 left-0 z-[2147483647] drop-shadow-cursor"
    >
      {KEYS.map((k) => (
        <path key={k} data-key={k} className={FILL[k]} />
      ))}
    </svg>
  )
}

/** Une frame du curseur en image fixe (logo), recadrée autour du centre, `scale` px par pixel. */
export function CursorGlyph({ frame, scale = 1 }: { frame: number; scale?: number }) {
  const rows = FRAMES[frame - 1] ?? []
  let reach = 0
  rows.forEach((row, y) => {
    ;[...row].forEach((k, x) => {
      if (k !== '.') reach = Math.max(reach, Math.abs(x - HOT), Math.abs(y + CURSOR_TOP - HOT))
    })
  })
  const side = 2 * reach + 1
  const paths = pixelPaths(rows, CURSOR_TOP)
  return (
    <svg
      aria-hidden
      width={side * scale}
      height={side * scale}
      viewBox={`${HOT - reach} ${HOT - reach} ${side} ${side}`}
      shapeRendering="crispEdges"
      className="shrink-0"
    >
      {[...paths].map(([k, d]) => (
        <path key={k} d={d} className={FILL[k]} />
      ))}
    </svg>
  )
}
