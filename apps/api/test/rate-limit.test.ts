import { describe, expect, it } from 'vitest'
import {
  createRateLimiter,
  createVerifyQueue,
  ipKey,
  verifySpacingMs,
} from '../src/auth/rate-limit.ts'

describe('createRateLimiter', () => {
  it('réserve chaque tentative immédiatement et bloque au-delà du quota', () => {
    const l = createRateLimiter(2, 1000)
    expect(l.consume('a', 0)).toBe(0)
    expect(l.consume('a', 0)).toBe(0)
    expect(l.consume('a', 0)).toBe(1)
    expect(l.consume('b', 0)).toBe(0)
  })

  it('libère après la fenêtre et sur reset', () => {
    const l = createRateLimiter(1, 1000)
    l.consume('a', 0)
    expect(l.consume('a', 500)).toBeGreaterThan(0)
    expect(l.consume('a', 1001)).toBe(0)
    l.reset('a')
    expect(l.count('a', 1002)).toBe(0)
  })

  it('borne le nombre de clés et d’horodatages', () => {
    const l = createRateLimiter(3, 1000, 2)
    for (let i = 0; i < 10; i++) l.consume(`k${i}`, 0)
    expect(l.size).toBe(2)
    for (let i = 0; i < 10; i++) l.consume('x', 0)
    expect(l.count('x', 0)).toBe(3)
  })
})

describe('verifySpacingMs', () => {
  it('100 ms de base, croît après 10 échecs, plafonne à 5 s', () => {
    expect(verifySpacingMs(0)).toBe(100)
    expect(verifySpacingMs(11)).toBe(350)
    expect(verifySpacingMs(1000)).toBe(5000)
  })
})

describe('ipKey', () => {
  it.each([
    ['1.2.3.4', '1.2.3.4'],
    ['::ffff:1.2.3.4', '1.2.3.4'],
    ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2::/64'],
    ['2001:db8:1:2::9', '2001:db8:1:2::/64'],
    ['2001:db8::1', '2001:db8:0:0::/64'],
  ])('%s → %s', (ip, key) => expect(ipKey(ip)).toBe(key))
})

describe('createVerifyQueue', () => {
  it('exécute une vérification à la fois, espacées', async () => {
    const q = createVerifyQueue(() => 20)
    let running = 0
    let maxRunning = 0
    const starts: number[] = []
    const task = async () => {
      running++
      maxRunning = Math.max(maxRunning, running)
      starts.push(Date.now())
      await new Promise((r) => setTimeout(r, 5))
      running--
    }
    await Promise.all([q.run('a', task), q.run('b', task), q.run('c', task)])
    expect(maxRunning).toBe(1)
    expect((starts[2] ?? 0) - (starts[0] ?? 0)).toBeGreaterThanOrEqual(40)
  })

  it('refuse au-delà de la file maximale', () => {
    const q = createVerifyQueue(() => 1000, 2)
    expect(q.run('a', async () => 1)).not.toBeNull()
    expect(q.run('b', async () => 1)).not.toBeNull()
    expect(q.run('c', async () => 1)).toBeNull()
  })

  it('borne les vérifications en attente par IP', () => {
    const q = createVerifyQueue(() => 1000, 20, 2)
    expect(q.run('a', async () => 1)).not.toBeNull()
    expect(q.run('a', async () => 1)).not.toBeNull()
    expect(q.run('a', async () => 1)).toBeNull()
    expect(q.run('b', async () => 1)).not.toBeNull()
  })
})
