// Recherche SSID / BSSID de la carte (ADR-037) : plusieurs termes, inclus ou exclus (préfixe « - »),
// en texte avec jokers ou en expressions régulières. Chaque terme devient un motif d'expression
// régulière PostgreSQL appliqué avec `~*` (insensible à la casse) ; le même motif sert en JS pour
// valider la saisie et pour les tests.

export type TermKind = 'ssid' | 'bssid'

/** Nombre maximal de termes par champ et longueur maximale d'un terme. */
export const MAX_TERMS = 12
export const MAX_TERM_LENGTH = 64

const REGEX_SPECIAL = /[\\^$.|+()[\]{}]/g

/**
 * Terme saisi → motif d'expression régulière.
 * - Expressions régulières : le terme tel quel (non ancré : `^` et `$` à écrire soi-même).
 * - Texte : `*` = n'importe quelle suite, `?` = un caractère, le reste littéral. Avec un joker, le
 *   motif couvre tout le SSID (« SFR* » = commence par SFR) ; sans joker, SSID qui contient le
 *   texte, BSSID qui commence par lui (tirets lus comme « : »).
 */
export function termPattern(term: string, opts: { kind: TermKind; regex: boolean }): string {
  const t = term.trim()
  if (opts.regex) return t
  const text = opts.kind === 'bssid' ? t.toLowerCase().replace(/-/g, ':') : t
  const body = text.replace(REGEX_SPECIAL, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')
  if (/[*?]/.test(text)) return `^${body}$`
  return opts.kind === 'bssid' ? `^${body}` : body
}

/** Message d'erreur si le motif n'est pas une expression régulière valide, sinon null. */
export function regexError(pattern: string): string | null {
  try {
    new RegExp(pattern)
    return null
  } catch (e) {
    return e instanceof Error ? e.message : 'Expression invalide'
  }
}

/** Termes saisis (« -X » = exclure X) → inclusions et exclusions, sans termes vides. */
export function splitTerms(terms: readonly string[]): { include: string[]; exclude: string[] } {
  const include: string[] = []
  const exclude: string[] = []
  for (const raw of terms) {
    const t = raw.trim()
    if (t.startsWith('-')) {
      const x = t.slice(1).trim()
      if (x) exclude.push(x)
    } else if (t) include.push(t)
  }
  return { include, exclude }
}
