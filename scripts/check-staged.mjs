#!/usr/bin/env node
// Garde-fou pre-commit : bloque toute donnée personnelle ou tout fichier lourd.
// Refuse : .csv / .gz / .pmtiles / .mbtiles / .sqlite / .dump hors tests/fixtures/, et tout fichier > 5 Mo.
import { execFileSync } from 'node:child_process'
import { statSync } from 'node:fs'

const MAX_BYTES = 5 * 1024 * 1024
const FORBIDDEN = /\.(csv|gz|pmtiles|mbtiles|sqlite|dump)$/i
const ALLOWED_DIR = /^tests\/fixtures\//
const FORBIDDEN_NAMES = /(^|\/)\.env(\.(?!example$)[^/]*)?$/

const staged = execFileSync(
  'git',
  ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'],
  {
    encoding: 'utf8',
  },
)
  .split('\0')
  .filter(Boolean)

const errors = []
for (const file of staged) {
  if (FORBIDDEN_NAMES.test(file)) errors.push(`${file} : fichier de secrets`)
  if (FORBIDDEN.test(file) && !ALLOWED_DIR.test(file)) {
    errors.push(`${file} : type de données interdit hors tests/fixtures/`)
  }
  try {
    const { size } = statSync(file)
    if (size > MAX_BYTES) errors.push(`${file} : ${(size / 1048576).toFixed(1)} Mo > 5 Mo`)
  } catch {
    // fichier absent du disque (renommé) : rien à vérifier
  }
}

if (errors.length > 0) {
  console.error('\n✖ Commit bloqué (données privées ou fichier trop lourd) :')
  for (const e of errors) console.error(`  - ${e}`)
  console.error('\nRetire-les de l’index : git restore --staged <fichier>\n')
  process.exit(1)
}
