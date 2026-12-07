import { expect, test } from '@playwright/test'

const password = process.env.E2E_PASSWORD ?? ''

test('statistiques : six onglets, onglet dans l’URL, graphiques', async ({ page }) => {
  test.skip(!password, 'E2E_PASSWORD non défini')
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))

  await page.goto('/login')
  await page.getByLabel('Mot de passe').fill(password)
  await page.getByRole('button', { name: 'Se connecter' }).click()
  await page.getByRole('link', { name: 'Statistiques' }).click()

  await expect(page.getByRole('tab', { name: 'Général', selected: true })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Chiffres clés' })).toContainText(
    'Réseaux Wi-Fi uniques',
  )
  await expect(page.getByRole('img', { name: 'Réseaux Wi-Fi dans le temps' })).toBeVisible()
  await expect(page.getByRole('img', { name: 'Chiffrement Wi-Fi', exact: true })).toBeVisible()

  const tabs: [string, string, string][] = [
    ['SSID / Constructeurs', 'ssids', 'SSID les plus fréquents'],
    ['Octet / Canal / Fichier', 'radio', 'Fichiers par application source'],
    ['Géographique', 'geo', 'Départements'],
    ['Appareils', 'devices', 'Appareils et firmwares sources'],
    ['Traitement', 'processing', 'Historique des imports'],
  ]
  for (const [label, id, heading] of tabs) {
    await page.getByRole('tab', { name: label }).click()
    await expect(page).toHaveURL(new RegExp(`tab=${id}`))
    await expect(page.getByRole('heading', { name: heading })).toBeVisible()
  }

  // L'onglet survit au rechargement (favori).
  await page.reload()
  await expect(page.getByRole('tab', { name: 'Traitement', selected: true })).toBeVisible()
  await page.screenshot({ path: 'test-results/stats.png' })
  expect(errors).toEqual([])
})
