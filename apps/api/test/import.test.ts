import { gzipSync } from 'node:zlib'
import type { ImportEvent, ImportFile } from '@makemywd/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_BBOX, generateCsv, makeNetworks } from '../src/seed/synthetic.ts'
import { createTestApp } from './helpers.ts'

const t = await createTestApp({ jobs: true })
let cookie = ''
const events: ImportEvent[] = []

beforeAll(async () => {
  cookie = await t.login()
  t.events.on('event', (e) => events.push(e))
})
afterAll(t.close)

const networks = makeNetworks(1, 400)
const file = (seed: number, steps = 300, edgeCases = false) =>
  generateCsv({
    seed,
    steps,
    networks,
    bbox: DEFAULT_BBOX,
    edgeCases,
    start: new Date(Date.UTC(2026, 0, seed, 9)),
  })

const upload = (name: string, body: string | Buffer) =>
  t.app.request(`/api/uploads?name=${encodeURIComponent(name)}`, {
    method: 'PUT',
    headers: { Cookie: cookie, 'Content-Type': 'application/octet-stream' },
    body,
  })

async function waitFor(ids: number[], timeoutMs = 30_000): Promise<ImportFile[]> {
  const until = Date.now() + timeoutMs
  for (;;) {
    const res = await t.app.request('/api/imports', { headers: { Cookie: cookie } })
    const all = (await res.json()) as ImportFile[]
    const files = all.filter((f) => ids.includes(f.id))
    if (
      files.length === ids.length &&
      files.every((f) => f.status === 'done' || f.status === 'error')
    ) {
      return files
    }
    if (Date.now() > until) throw new Error(`Imports non terminés : ${JSON.stringify(files)}`)
    await new Promise((r) => setTimeout(r, 200))
  }
}

async function snapshot() {
  const { rows } = await t.pool.query(`
    SELECT (SELECT count(*) FROM observation)::int AS observations,
           (SELECT count(*) FROM network)::int AS networks,
           (SELECT md5(string_agg(concat_ws('|', bssid, obs_count, session_count, day_count,
                   first_seen, last_seen, round(lat::numeric, 7), round(lon::numeric, 7), best_rssi), ',' ORDER BY bssid))
            FROM network) AS digest`)
  return rows[0]
}

describe('import', () => {
  it('importe 3 fichiers en parallèle, chacun avec sa progression', async () => {
    const responses = await Promise.all([
      upload('drive-a.csv', file(1, 300, true)),
      upload('drive-b.csv.gz', gzipSync(file(2))),
      upload('drive-c.csv', file(3)),
    ])
    expect(responses.map((r) => r.status)).toEqual([201, 201, 201])
    const ids = await Promise.all(
      responses.map(async (r) => ((await r.json()) as { id: number }).id),
    )
    const files = await waitFor(ids)

    for (const f of files) {
      expect(f.status).toBe('done')
      expect(f.rowsAccepted).toBeGreaterThan(0)
      expect(f.device).toMatchObject({ brand: 'GhostESP', format: 'WigleWifi-1.6' })
      // Chaque fichier a émis ses propres événements : analyse puis terminé.
      const own = events.filter((e) => e.id === f.id).map((e) => e.status)
      expect(own).toContain('parsing')
      expect(own.at(-1)).toBe('done')
    }

    const a = files.find((f) => f.filename === 'drive-a.csv')
    expect(a?.rejectsByReason).toEqual({
      zero_coords: 1,
      missing_coords: 1,
      low_accuracy: 1,
      bad_rssi: 1,
      truncated: 1,
    })
    expect(a?.newNetworks).toBeGreaterThan(0)
    const quoted = await t.pool.query(`SELECT ssid FROM network WHERE bssid = '02:00:5e:00:00:01'`)
    expect(quoted.rows[0]?.ssid).toBe('Café, "libre"')

    const report = await t.app.request(`/api/imports/${a?.id}/rejects`, {
      headers: { Cookie: cookie },
    })
    const text = await report.text()
    expect(text.split('\n').filter(Boolean)).toHaveLength(6) // en-tête + 5 rejets
    expect(text).toContain('zero_coords')
  })

  it('refuse un fichier déjà importé (même SHA-256)', async () => {
    const res = await upload('copie.csv', file(3))
    expect(res.status).toBe(409)
  })

  it('refuse une extension ou un contenu invalides', async () => {
    expect((await upload('x.txt', 'a')).status).toBe(400)
    expect((await upload('x.csv', Buffer.from([0, 1, 2, 3]))).status).toBe(415)
  })

  it('dédoublonne une observation présente dans deux fichiers', async () => {
    const before = await snapshot()
    // Même contenu que drive-c, avec une ligne d'en-tête différente → autre hash, mêmes observations.
    const same = file(3).replace('appRelease=GhostESP', 'appRelease=Biscuit')
    const res = await upload('drive-c-bis.csv', same)
    const { id } = (await res.json()) as { id: number }
    const [f] = await waitFor([id])
    expect(f?.rowsDuplicate).toBe(f?.rowsAccepted)
    expect((await snapshot())?.observations).toBe(before?.observations)

    // Supprimer la copie ne doit rien retirer : les observations restent liées à drive-c.
    await t.app.request(`/api/imports/${id}`, { method: 'DELETE', headers: { Cookie: cookie } })
    await waitDeleted(id)
    expect((await snapshot())?.observations).toBe(before?.observations)
  })

  it('la suppression d’un fichier remet les compteurs à l’identique', async () => {
    const before = await snapshot()
    const res = await upload('drive-d.csv', file(4, 400))
    const { id } = (await res.json()) as { id: number }
    await waitFor([id])
    const during = await snapshot()
    expect(during?.observations).toBeGreaterThan(before?.observations)

    const del = await t.app.request(`/api/imports/${id}`, {
      method: 'DELETE',
      headers: { Cookie: cookie },
    })
    expect(del.status).toBe(202)
    await waitDeleted(id)
    expect(await snapshot()).toEqual(before)
  })

  it('recalcule un fichier à la demande', async () => {
    const { rows } = await t.pool.query<{ id: number }>(
      'SELECT id FROM source_file ORDER BY id LIMIT 1',
    )
    const res = await t.app.request(`/api/imports/${rows[0]?.id}/recalc`, {
      method: 'POST',
      headers: { Cookie: cookie },
    })
    expect(res.status).toBe(202)
    await jobsIdle()
  })

  it('position fixe d’un fichier : enregistrée, validée, retirée', async () => {
    const { rows } = await t.pool.query<{ id: number }>(
      'SELECT id FROM source_file ORDER BY id LIMIT 1',
    )
    const id = rows[0]?.id
    const put = (body: unknown) =>
      t.app.request(`/api/imports/${id}/fixed-position`, {
        method: 'PUT',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
    expect((await put({ lat: 91, lon: 0 })).status).toBe(400)
    expect((await put({ lat: 'x' })).status).toBe(400)
    expect((await put({ lat: 45.75, lon: 4.85 })).status).toBe(202)
    await jobsIdle()
    const list = (await (
      await t.app.request('/api/imports', { headers: { Cookie: cookie } })
    ).json()) as { id: number; fixedLat: number | null; fixedLon: number | null }[]
    expect(list.find((f) => f.id === id)).toMatchObject({ fixedLat: 45.75, fixedLon: 4.85 })
    expect((await put(null)).status).toBe(202)
    await jobsIdle()
    const { rows: after } = await t.pool.query('SELECT fixed_lat FROM source_file WHERE id = $1', [
      id,
    ])
    expect(after[0]?.fixed_lat).toBeNull()
  })
})

/** Attend la fin des jobs : ne rien laisser tourner après un test. */
async function jobsIdle() {
  const until = Date.now() + 30_000
  for (;;) {
    const { rows: q } = await t.pool.query(
      `SELECT count(*)::int AS n FROM pgboss.job WHERE name = 'import' AND state IN ('created', 'active', 'retry')`,
    )
    if (q[0]?.n === 0 || Date.now() > until) break
    await new Promise((r) => setTimeout(r, 200))
  }
}

async function waitDeleted(id: number) {
  const until = Date.now() + 30_000
  while (Date.now() < until) {
    const { rowCount } = await t.pool.query('SELECT 1 FROM source_file WHERE id = $1', [id])
    if (!rowCount) return
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error('Suppression non terminée')
}
