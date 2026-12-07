import { expect, test } from '@playwright/test'

const password = process.env.E2E_PASSWORD ?? ''

test('redirige vers la connexion puis ouvre la page authentifiée', async ({ page }) => {
  test.skip(!password, 'E2E_PASSWORD non défini')
  await page.goto('/map')
  await expect(page).toHaveURL(/\/login$/)
  await page.screenshot({ path: '../../test-results/login.png' })

  await page.getByLabel('Mot de passe').fill('mauvais')
  await page.getByRole('button', { name: 'Se connecter' }).click()
  await expect(page.getByRole('alert')).toHaveText('Mot de passe incorrect')

  await page.getByLabel('Mot de passe').fill(password)
  await page.getByRole('button', { name: 'Se connecter' }).click()
  await expect(page.getByRole('navigation', { name: 'Navigation principale' })).toBeVisible()
  await page.getByRole('link', { name: 'Carte' }).click()
  await expect(page.getByRole('complementary', { name: 'Paramètres de la carte' })).toBeVisible()
  await page.screenshot({ path: '../../test-results/shell.png' })

  await page.getByRole('button', { name: 'Se déconnecter' }).click()
  await expect(page).toHaveURL(/\/login$/)
})
