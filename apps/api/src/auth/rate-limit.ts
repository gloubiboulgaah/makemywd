/**
 * Limiteur de tentatives en mémoire (fenêtre glissante par clé). Suffisant pour un compte unique.
 * `consume` réserve la tentative de façon synchrone AVANT toute vérification asynchrone :
 * des requêtes concurrentes ne peuvent pas dépasser le quota (pas de TOCTOU).
 * Mémoire bornée : au plus `max` horodatages par clé et `maxKeys` clés (la plus ancienne est évincée).
 */
export function createRateLimiter(max: number, windowMs: number, maxKeys = 10_000) {
  const hits = new Map<string, number[]>()
  const recent = (key: string, now: number) => {
    const list = (hits.get(key) ?? []).filter((t) => now - t < windowMs)
    hits.delete(key) // ré-insertion = clé la plus récente (ordre d'insertion de Map)
    hits.set(key, list)
    if (hits.size > maxKeys) hits.delete(hits.keys().next().value as string)
    return list
  }
  return {
    /** Réserve une tentative. Renvoie 0 si autorisée, sinon le nombre de secondes à attendre. */
    consume(key: string, now = Date.now()): number {
      const list = recent(key, now)
      if (list.length >= max) return Math.ceil((windowMs - (now - (list[0] ?? now))) / 1000)
      list.push(now)
      return 0
    },
    count(key: string, now = Date.now()): number {
      return recent(key, now).length
    },
    reset(key: string): void {
      hits.delete(key)
    },
    get size() {
      return hits.size
    },
  }
}

/** Espacement minimal entre deux vérifications, qui croît avec les échecs récents (plafond 5 s). */
export function verifySpacingMs(recentFailures: number): number {
  const FREE = 10
  return 100 + Math.min(Math.max(recentFailures - FREE, 0) * 250, 4900)
}

/** Clé de limitation : IPv4 telle quelle (y compris ::ffff:a.b.c.d), IPv6 regroupée par /64. */
export function ipKey(ip: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)
  if (mapped?.[1]) return mapped[1]
  if (!ip.includes(':')) return ip
  const [head = '', tail = ''] = ip.toLowerCase().split('::')
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const full = ip.includes('::')
    ? [...left, ...Array(Math.max(8 - left.length - right.length, 0)).fill('0'), ...right]
    : left
  return `${full
    .slice(0, 4)
    .map((h) => Number.parseInt(h || '0', 16).toString(16))
    .join(':')}::/64`
}

/**
 * Sérialise les vérifications de mot de passe : une seule à la fois, espacées d'au moins
 * `spacing()` ms. Le débit global est plafonné quel que soit le nombre de requêtes simultanées,
 * sans jamais verrouiller le compte. Admission : au plus `maxPerKey` vérifications en attente
 * par clé IP (plusieurs onglets restent possibles) et `maxPending` au total ; sinon null.
 */
export function createVerifyQueue(spacing: () => number, maxPending = 20, maxPerKey = 3) {
  let chain: Promise<unknown> = Promise.resolve()
  let total = 0
  const perKey = new Map<string, number>()
  return {
    run<T>(key: string, task: () => Promise<T>): Promise<T> | null {
      const mine = perKey.get(key) ?? 0
      if (mine >= maxPerKey || total >= maxPending) return null
      perKey.set(key, mine + 1)
      total++
      const result = chain.then(async () => {
        await new Promise((r) => setTimeout(r, spacing()))
        return task()
      })
      chain = result
        .catch(() => undefined)
        .finally(() => {
          total--
          const left = (perKey.get(key) ?? 1) - 1
          if (left > 0) perKey.set(key, left)
          else perKey.delete(key)
        })
      return result
    },
    get pending() {
      return total
    },
  }
}
