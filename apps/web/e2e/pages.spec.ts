import { expect, test } from '@playwright/test'

const password = process.env.E2E_PASSWORD ?? ''

test.beforeEach(async ({ page }) => {
  test.skip(!password, 'E2E_PASSWORD non défini')
  await page.goto('/login')
  await page.getByLabel('Mot de passe').fill(password)
  await page.getByRole('button', { name: 'Se connecter' }).click()
  await expect(page.getByRole('link', { name: 'Carte' })).toBeVisible()
})

test('aide : sommaire, testeur d’expressions régulières (ADR-042)', async ({ page }) => {
  await page.getByRole('link', { name: 'Aide' }).click()
  await expect(page.getByRole('heading', { name: 'Chiffrements Wi-Fi' })).toBeVisible()
  await page.getByRole('navigation', { name: 'Sommaire de l’aide' }).getByText('Recherche').click()
  await expect(page).toHaveURL(/#regex/)

  const term = page.getByLabel('Terme')
  const results = page.getByRole('list', { name: 'Résultat' })
  await term.fill('^SFR_')
  await expect(results.getByText('SFR_5G')).toBeVisible()
  await expect(results.locator('li', { hasText: 'SFR_5G' })).toContainText('✓')
  await expect(results.locator('li', { hasText: 'Ma Livebox' })).not.toContainText('✓')
  // Expression invalide : signalée, rien ne correspond.
  await term.fill('(SFR')
  await expect(page.getByText(/invalide/)).toBeVisible()
  await page.screenshot({ path: '../../test-results/help-regex.png' })
})

test('paramètres : modifier une couleur, annuler sans rien enregistrer (ADR-041)', async ({
  page,
}) => {
  await page.getByRole('link', { name: 'Paramètres' }).click()
  const save = page.getByRole('button', { name: 'Enregistrer' })
  await expect(save).toBeDisabled()
  const hex = page.getByLabel('Fond Nightvision (hexadécimal)')
  const before = await hex.inputValue()
  await hex.fill('#123456')
  await expect(save).toBeEnabled()
  await expect(page.getByLabel('Fond Nightvision', { exact: true })).toHaveValue('#123456')
  await page.screenshot({ path: '../../test-results/settings.png' })
  await page.getByRole('button', { name: 'Annuler' }).click()
  await expect(hex).toHaveValue(before)
  await expect(save).toBeDisabled()
})
