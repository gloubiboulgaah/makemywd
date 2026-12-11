#!/usr/bin/env node
// Convertit le dessin Pixilart du curseur en grilles de pixels (apps/web/src/ui/cursor/frames.ts) et en
// favicon (apps/web/public/favicon.svg, frame du logo sur le fond du site).
// Usage : node scripts/pixil-cursor.mjs [fichier.pixil]
// Les couleurs du dessin deviennent des lettres (a, b, …) dans l'ordre d'apparition ; à l'écran, elles
// viennent des tokens --color-cursor-* de theme.css. Opacité partielle conservée (lettre distincte).

import { readFileSync, writeFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'

const SRC = process.argv[2] ?? 'apps/web/public/cursor/cursor_frames.pixil'
const OUT = 'apps/web/src/ui/cursor/frames.ts'
const FAVICON = 'apps/web/public/favicon.svg'
const LOGO_FRAME = 7
const BG = '#070b12' // --color-bg de theme.css

/** PNG 8 bits RGBA, RGB ou palette, non entrelacé → pixels [r, g, b, a]. */
function decodePng(buf) {
  let p = 8
  let w = 0
  let h = 0
  let ct = 0
  let plte
  let trns
  const idat = []
  while (p < buf.length) {
    const len = buf.readUInt32BE(p)
    const type = buf.toString('ascii', p + 4, p + 8)
    const d = buf.subarray(p + 8, p + 8 + len)
    if (type === 'IHDR') {
      w = d.readUInt32BE(0)
      h = d.readUInt32BE(4)
      ct = d[9]
      if (d[8] !== 8 || d[12])
        throw new Error('PNG non pris en charge (8 bits non entrelacé requis)')
    } else if (type === 'PLTE') plte = d
    else if (type === 'tRNS') trns = d
    else if (type === 'IDAT') idat.push(d)
    p += 12 + len
  }
  const ch = { 6: 4, 2: 3, 3: 1 }[ct]
  if (!ch) throw new Error(`type de couleur PNG ${ct} non pris en charge`)
  const stride = w * ch
  const raw = inflateSync(Buffer.concat(idat))
  const out = Buffer.alloc(h * stride)
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)]
    for (let x = 0; x < stride; x++) {
      const i = y * stride + x
      const a = x >= ch ? out[i - ch] : 0
      const b = y ? out[i - stride] : 0
      const c = x >= ch && y ? out[i - stride - ch] : 0
      let v = raw[y * (stride + 1) + 1 + x]
      if (f === 1) v += a
      else if (f === 2) v += b
      else if (f === 3) v += (a + b) >> 1
      else if (f === 4) {
        const q = a + b - c
        const pa = Math.abs(q - a)
        const pb = Math.abs(q - b)
        const pc = Math.abs(q - c)
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
      out[i] = v & 255
    }
  }
  return Array.from({ length: w * h }, (_, i) => {
    if (ct === 3) {
      const k = out[i]
      return [
        plte[k * 3],
        plte[k * 3 + 1],
        plte[k * 3 + 2],
        trns && k < trns.length ? trns[k] : 255,
      ]
    }
    const o = i * ch
    return [out[o], out[o + 1], out[o + 2], ch === 4 ? out[o + 3] : 255]
  })
}

const hex = (n) => n.toString(16).padStart(2, '0')
const color = ([r, g, b, a]) => `#${hex(r)}${hex(g)}${hex(b)}${a === 255 ? '' : hex(a)}`

const doc = JSON.parse(readFileSync(SRC, 'utf8'))
const W = doc.width
const H = doc.height
const palette = new Map() // couleur → lettre
// Calque du dessus en premier dans le fichier : le premier pixel non transparent l'emporte.
const grids = doc.frames.map((frame) => {
  const layers = frame.layers.map((l) => ({
    alpha: l.opacity ?? 1,
    px: decodePng(Buffer.from(l.src.slice(l.src.indexOf('base64,') + 7), 'base64')),
  }))
  return Array.from({ length: H }, (_, y) =>
    Array.from({ length: W }, (_, x) => {
      for (const l of layers) {
        const [r, g, b, a] = l.px[y * W + x]
        const alpha = Math.round(a * l.alpha)
        if (!alpha) continue
        const c = color([r, g, b, alpha])
        if (!palette.has(c)) palette.set(c, String.fromCharCode(97 + palette.size))
        return palette.get(c)
      }
      return '.'
    }).join(''),
  )
})

// Lignes vides communes à toutes les frames retirées en haut et en bas (TOP = première ligne gardée).
const used = (y) => grids.some((g) => g[y] !== '.'.repeat(W))
let top = 0
let bottom = H - 1
while (top < bottom && !used(top)) top++
while (bottom > top && !used(bottom)) bottom--

const colors = [...palette].map(([c, k]) => `${k}: '${c}'`).join(', ')
writeFileSync(
  OUT,
  `// Généré par scripts/pixil-cursor.mjs depuis ${SRC}.
// Une chaîne par ligne de pixels, un caractère par pixel : '.' transparent, une lettre par couleur.

/** Couleurs du dessin d'origine ; à l'écran, les tokens --color-cursor-<lettre> de theme.css font foi. */
export const SOURCE_COLORS = { ${colors} } as const

/** Côté de l'image (px) ; le point visé est le pixel central. */
export const CURSOR_SIZE = ${W}

/** Ligne de l'image où commencent les grilles (les lignes vides au-dessus sont retirées). */
export const CURSOR_TOP = ${top}

/** Frames dans l'ordre du fichier : FRAMES[0] est la frame 1. */
export const FRAMES: readonly (readonly string[])[] = [
${grids
  .map(
    (g, i) =>
      `  // ${i + 1}\n  [\n${g
        .slice(top, bottom + 1)
        .map((r) => `    '${r}',`)
        .join('\n')}\n  ],`,
  )
  .join('\n')}
]
`,
)

// Favicon : la frame du logo, recadrée en carré autour du centre (2 px de marge), sur le fond du site.
const logo = grids[LOGO_FRAME - 1]
const cx = (W - 1) / 2
const cy = (H - 1) / 2
let reach = 0
logo.forEach((row, y) => {
  ;[...row].forEach((k, x) => {
    if (k !== '.') reach = Math.max(reach, Math.abs(x - cx), Math.abs(y - cy))
  })
})
const half = reach + 2
const x0 = cx - half
const y0 = cy - half
const side = 2 * half + 1
const paths = new Map()
logo.forEach((row, y) => {
  for (const m of row.matchAll(/([a-z])\1*/g)) {
    const d = `M${m.index - x0} ${y - y0}h${m[0].length}v1h-${m[0].length}z`
    paths.set(m[1], (paths.get(m[1]) ?? '') + d)
  }
})
const byKey = new Map([...palette].map(([c, k]) => [k, c]))
writeFileSync(
  FAVICON,
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${side} ${side}" shape-rendering="crispEdges">
  <title>MakemyWD</title>
  <rect width="${side}" height="${side}" fill="${BG}"/>
${[...paths].map(([k, d]) => `  <path fill="${byKey.get(k)}" d="${d}"/>`).join('\n')}
</svg>
`,
)

console.log(
  `${grids.length} frames ${W}×${H}, couleurs ${colors} → ${OUT} (lignes ${top}–${bottom}), ${FAVICON}`,
)
