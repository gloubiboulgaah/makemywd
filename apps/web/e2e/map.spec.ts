import type { ImportFile, NetworkDetail, NetworkList } from '@makemywd/shared'
import { expect, test } from '@playwright/test'
import { DEFAULT_BBOX, generateCsv, makeNetworks } from '../../api/src/seed/synthetic.ts'

const password = process.env.E2E_PASSWORD ?? ''
const WORLD = 40075016.68557849

/** Cellule z/cx/cy (128 par tuile) contenant le point. */
function cellOf(lon: number, lat: number, z: number) {
  const size = WORLD / 2 ** z / 128
  const x = (lon * WORLD) / 360 + WORLD / 2
  const y =
    (Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * WORLD) / (2 * Math.PI) + WORLD / 2
  return `${z}/${Math.floor(x / size)}/${Math.floor(y / size)}`
}

test('carte : tuiles, coloration, filtres dans l’URL, fiche réseau', async ({ page }) => {
  test.skip(!password, 'E2E_PASSWORD non défini')
  test.setTimeout(120_000)

  await page.goto('/login')
  await page.getByLabel('Mot de passe').fill(password)
  await page.getByRole('button', { name: 'Se connecter' }).click()
  await expect(page.getByRole('link', { name: 'Carte' })).toBeVisible()

  // Données synthétiques propres à ce test.
  const seed = (Date.now() % 1_000_000) + 7
  const csv = generateCsv({
    seed,
    steps: 600,
    networks: makeNetworks(seed, 300, DEFAULT_BBOX),
    bbox: DEFAULT_BBOX,
  })
  const up = await page.request.put(`/api/uploads?name=e2e-map-${seed}.csv`, {
    data: Buffer.from(csv),
  })
  expect(up.ok()).toBe(true)
  const { id } = (await up.json()) as { id: number }
  await expect
    .poll(
      async () => {
        const list = (await (await page.request.get('/api/imports')).json()) as ImportFile[]
        return list.find((f) => f.id === id)?.status
      },
      { timeout: 60_000 },
    )
    .toBe('done')

  // Un réseau de la zone (cellule de ≈ 5 km : seuls les réseaux croisés par le trajet simulé ont
  // une position, une petite cellule peut être vide), pour viser un carré individuel.
  const lat0 = (DEFAULT_BBOX.minLat + DEFAULT_BBOX.maxLat) / 2
  const lon0 = (DEFAULT_BBOX.minLon + DEFAULT_BBOX.maxLon) / 2
  const cell = (await (
    await page.request.get(`/api/networks?cell=${cellOf(lon0, lat0, 6)}&limit=1`)
  ).json()) as NetworkList
  const bssid = cell.items[0]?.bssid ?? ''
  expect(bssid).not.toBe('')
  const net = (await (await page.request.get(`/api/networks/${bssid}`)).json()) as NetworkDetail

  // Vue agrégée : la tuile réseaux répond et la légende invite à zoomer.
  const tile = page.waitForResponse(
    (r) => r.url().includes('/tiles/networks/13/') && r.status() === 200,
  )
  await page.goto(`/map?lat=${lat0}&lon=${lon0}&z=13`)
  await tile
  await expect(page.getByText('Zoomez au niveau 16 pour voir chaque SSID.')).toBeVisible()

  // Coloration : changement immédiat, reflété dans l'URL.
  await page.getByRole('combobox', { name: 'Coloration' }).click()
  await page.getByRole('option', { name: /QoS/ }).click()
  await expect(page).toHaveURL(/coloring=qos/)
  await expect(page.getByRole('region', { name: 'Légende' })).toContainText(
    'Qualité de l’estimation',
  )

  // Routes du fond : masquables, reflété dans l'URL.
  await page.getByLabel('Masquer les routes').check()
  await expect(page).toHaveURL(/roads=false/)
  await page.screenshot({ path: '../../test-results/map-sans-routes.png' })
  await page.getByLabel('Masquer les routes').uncheck()
  await expect(page).not.toHaveURL(/roads=false/)

  // Filtre SSID : appliqué par « Filtrer », reflété dans l'URL (liste de termes) et dans l'URL des
  // tuiles (motif). Le texte saisi compte comme un terme à afficher (ADR-037).
  const filtered = page.waitForResponse(
    (r) => r.url().includes('/tiles/networks/') && r.url().includes('ssid=Livebox'),
  )
  const ssid = page.getByLabel('SSID', { exact: true })
  await ssid.fill('Livebox')
  await page.getByRole('button', { name: 'Filtrer' }).click()
  await expect(page).toHaveURL(/ssid=%5B%22Livebox%22%5D/)
  await filtered
  await expect(page.getByRole('list', { name: 'Termes SSID' })).toContainText('Livebox')

  // Exclusion (« − ») et chiffrement (bascule) : passent dans les paramètres des tuiles.
  const excluded = page.waitForResponse(
    (r) =>
      r.url().includes('/tiles/networks/') &&
      r.url().includes('xssid=') &&
      /[?&]sec=[^&]*/.test(r.url()),
  )
  await ssid.fill('Bbox*')
  await page.getByRole('button', { name: 'Exclure SSID' }).click()
  await expect(page.getByRole('list', { name: 'Termes SSID' })).toContainText('−Bbox*')
  await page.getByRole('button', { name: 'WEP', exact: true }).click()
  await page.getByRole('button', { name: 'Filtrer' }).click()
  await expect(page).toHaveURL(/xssid|Bbox/)
  await expect(page).toHaveURL(/sec=/)
  await excluded
  await page.screenshot({ path: '../../test-results/map-aggregated.png' })
  await page.getByRole('button', { name: 'Effacer les filtres' }).click()
  await expect(page).not.toHaveURL(/ssid=|sec=/)

  // Vue individuelle centrée sur le réseau : clic au centre → fiche.
  await page.goto(`/map?lat=${net.lat}&lon=${net.lon}&z=18`)
  await page.waitForResponse((r) => r.url().includes('/tiles/networks/18/') && r.status() === 200)
  await page.waitForTimeout(800)
  const box = await page.getByRole('application', { name: 'Carte des réseaux' }).boundingBox()
  if (!box) throw new Error('carte absente')
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  const card = page.getByRole('region', { name: 'Fiche réseau' })
  await expect(card).toBeVisible()
  await expect(card).toContainText(net.bssid.toUpperCase())
  await page.screenshot({ path: '../../test-results/map-network.png' })

  await page.request.delete(`/api/imports/${id}`)
})
