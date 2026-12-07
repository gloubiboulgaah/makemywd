import { afterAll, describe, expect, it } from 'vitest'
import { createTestApp, TEST_PASSWORD } from './helpers.ts'

const { app, pool } = await createTestApp()
afterAll(() => pool.end())

const login = (password: string, ip = '10.0.0.1') =>
  app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
    body: JSON.stringify({ password }),
  })

describe('auth', () => {
  it('refuse les routes API et les tuiles sans session', async () => {
    expect((await app.request('/api/config')).status).toBe(401)
    expect((await app.request('/tiles/networks/0/0/0')).status).toBe(401)
  })

  it('laisse passer health et robots.txt, avec noindex', async () => {
    const res = await app.request('/robots.txt')
    expect(await res.text()).toContain('Disallow: /')
    expect(res.headers.get('X-Robots-Tag')).toContain('noindex')
    expect((await app.request('/api/health')).status).toBe(200)
  })

  it('refuse un mauvais mot de passe', async () => {
    expect((await login('nope', '10.0.0.2')).status).toBe(401)
  })

  it('ouvre une session avec un cookie httpOnly SameSite=Strict, puis la ferme', async () => {
    const res = await login(TEST_PASSWORD, '10.0.0.3')
    expect(res.status).toBe(200)
    const setCookie = res.headers.get('Set-Cookie') ?? ''
    expect(setCookie).toMatch(/HttpOnly/i)
    expect(setCookie).toMatch(/SameSite=Strict/i)
    const cookie = setCookie.split(';')[0] ?? ''

    const me = await app.request('/api/config', { headers: { Cookie: cookie } })
    expect(me.status).toBe(200)

    await app.request('/api/auth/logout', { method: 'POST', headers: { Cookie: cookie } })
    expect((await app.request('/api/config', { headers: { Cookie: cookie } })).status).toBe(401)
  })

  it('bloque après 5 échecs depuis la même IP', async () => {
    for (let i = 0; i < 5; i++) await login('bad', '10.0.0.9')
    const res = await login(TEST_PASSWORD, '10.0.0.9')
    expect(res.status).toBe(429)
  })
})
