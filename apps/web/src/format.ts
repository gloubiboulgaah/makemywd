const nf = new Intl.NumberFormat('fr-FR')
export const fmtInt = (n: number | null | undefined) => (n == null ? '–' : nf.format(Math.round(n)))

export function fmtBytes(n: number) {
  if (n < 1024) return `${n} o`
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} Ko`
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} Mo`
  return `${(n / 1024 ** 3).toFixed(2)} Go`
}

export function fmtMs(ms: number | null | undefined) {
  if (ms == null) return '–'
  if (ms < 1000) return `${ms} ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`
  return `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`
}

const df = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' })
export const fmtDate = (iso: string | null) => (iso ? df.format(new Date(iso)) : '–')
