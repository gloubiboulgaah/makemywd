import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { JSON_BODY_MAX } from '../src/security.ts'
import { createTestApp } from './helpers.ts'

// Durcissement HTTP (ADR-043).
describe('en-têtes, écritures same-origin, limites, front construit', () => {
  const dist = mkdtempSync(join(tmpdir(), 'mwd-dist-'))
  mkdirSync(join(dist, 'assets'))
  writeFileSync(
    join(dist, 'index.html'),
    '<!doctype html><meta property="csp-nonce" nonce="MWD_CSP_NONCE"><title>MakemyWD</title>',
  )
  writeFileSync(join(dist, 'assets', 'app-abc123.js'), 'console.log(1)')
  writeFileSync(join(dist, 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>')

  let t: Awaited<ReturnType<typeof createTestApp>>
  let cookie = ''
  beforeAll(async () => {
    t = await createTestApp({ env: { WEB_DIST_DIR: dist } })
    cookie = await t.login()
  })
  afterAll(() => t.close())

  it('CSP stricte : pas de script inline ni tiers, fond OpenFreeMap seul autorisé en sortie', async () => {
    const res = await t.app.request('/login')
    const csp = res.headers.get('Content-Security-Policy') ?? ''
    expect(csp).toContain("script-src 'self'")
    expect(csp).not.toMatch(/script-src[^;]*unsafe/)
    expect(csp).toContain("connect-src 'self' https://tiles.openfreemap.org")
    expect(csp).toContain("worker-src 'self' blob:")
    expect(csp).toContain("frame-ancestors 'none'")
    expect(csp).toContain("object-src 'none'")
    expect(res.headers.get('X-Frame-Options')).toBe('DENY')
    expect(res.headers.get('Referrer-Policy')).toBe('no-referrer')
    expect(res.headers.get('Permissions-Policy')).toContain('geolocation=()')
    expect(res.headers.get('X-Robots-Tag')).toContain('noindex')
  })

  it('sert le front : routes client → index.html, assets en cache long, asset absent → 404', async () => {
    const page = await t.app.request('/map?lat=1')
    expect(page.status).toBe(200)
    const html = await page.text()
    expect(html).toContain('<title>MakemyWD</title>')
    expect(page.headers.get('Cache-Control')).toBe('no-store')
    // Nonce neuf à chaque page, identique dans la page et dans la CSP.
    const nonce = /nonce="([^"]+)"/.exec(html)?.[1] ?? ''
    expect(nonce).toMatch(/^[A-Za-z0-9+/=_-]{16,}$/)
    expect(page.headers.get('Content-Security-Policy')).toContain(
      `style-src 'self' 'nonce-${nonce}'`,
    )
    const again = await (await t.app.request('/')).text()
    expect(again).not.toContain(nonce)
    expect(again).not.toContain('MWD_CSP_NONCE')

    const asset = await t.app.request('/assets/app-abc123.js')
    expect(asset.status).toBe(200)
    expect(asset.headers.get('Cache-Control')).toContain('immutable')

    expect((await t.app.request('/assets/absent.js')).status).toBe(404)
    expect((await t.app.request('/favicon.svg')).status).toBe(200)
    // L'API et les tuiles ne tombent jamais sur la page.
    expect((await t.app.request('/api/inconnue', { headers: { Cookie: cookie } })).status).toBe(404)
    expect((await t.app.request('/tiles/networks/1/0/0')).status).toBe(401)
  })

  it('refuse les écritures déclarées cross-site, connexion comprise', async () => {
    const cross = await t.app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'cross-site' },
      body: JSON.stringify({ password: 'x' }),
    })
    expect(cross.status).toBe(403)
    const sameSite = await t.app.request('/api/settings/palette', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Sec-Fetch-Site': 'same-site',
        Cookie: cookie,
      },
      body: '{}',
    })
    expect(sameSite.status).toBe(403)
    const same = await t.app.request('/api/settings/palette', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Sec-Fetch-Site': 'same-origin',
        Cookie: cookie,
      },
      body: '{}',
    })
    expect(same.status).toBe(200)
    // Lecture cross-site : permise (le cookie Strict n'est de toute façon pas envoyé).
    const read = await t.app.request('/api/health', { headers: { 'Sec-Fetch-Site': 'cross-site' } })
    expect(read.status).toBe(200)
  })

  it('borne les corps JSON, pas les envois de fichiers', async () => {
    const big = JSON.stringify({ stats: { daily: 'x'.repeat(JSON_BODY_MAX) } })
    const res = await t.app.request('/api/settings/palette', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: big,
    })
    expect(res.status).toBe(413)
    // L'envoi de fichier garde sa propre limite (UPLOAD_MAX_MB) : un corps > 64 Kio passe ce filtre.
    const upload = await t.app.request('/api/uploads?name=a.csv', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/octet-stream', Cookie: cookie },
      body: `WigleWifi-1.6\n${'x'.repeat(JSON_BODY_MAX + 10)}`,
    })
    expect(upload.status).not.toBe(413)
  })
})

describe('délai maximal des tuiles', () => {
  // Faux Martin qui ne répond jamais.
  const silent = createServer(() => {})
  let t: Awaited<ReturnType<typeof createTestApp>>
  let cookie = ''
  beforeAll(async () => {
    await new Promise<void>((ok) => silent.listen(0, '127.0.0.1', ok))
    const { port } = silent.address() as AddressInfo
    t = await createTestApp({
      env: { MARTIN_URL: `http://127.0.0.1:${port}`, TILE_TIMEOUT_MS: '200' },
    })
    cookie = await t.login()
  })
  afterAll(async () => {
    await t.close()
    silent.closeAllConnections()
    await new Promise((ok) => silent.close(ok))
  })

  it('504 au lieu d’attendre indéfiniment', async () => {
    const res = await t.app.request('/tiles/networks/14/8369/5981', { headers: { Cookie: cookie } })
    expect(res.status).toBe(504)
  })
})
