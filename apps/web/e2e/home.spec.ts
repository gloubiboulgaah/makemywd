import { expect, test } from '@playwright/test'

const password = process.env.E2E_PASSWORD ?? ''

for (const width of [1440, 1280]) {
  test(`accueil à ${width} px : chiffres, anneaux, carte compacte, séries`, async ({ page }) => {
    test.skip(!password, 'E2E_PASSWORD non défini')
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.setViewportSize({ width, height: 900 })

    await page.goto('/login')
    await page.getByLabel('Mot de passe').fill(password)
    await page.getByRole('button', { name: 'Se connecter' }).click()

    const figures = page.getByRole('region', { name: 'Chiffres clés' })
    for (const label of [
      'Réseaux Wi-Fi uniques',
      'Nouveaux aujourd’hui',
      'Observations Wi-Fi',
      'Ouverts ou fragiles',
      'Dernier import',
    ])
      await expect(figures).toContainText(label)
    for (const name of ['Chiffrement Wi-Fi', 'Types de réseaux', 'Bandes Wi-Fi'])
      await expect(page.getByRole('img', { name, exact: true })).toBeVisible()
    await expect(page.getByRole('img', { name: 'Réseaux Wi-Fi dans le temps' })).toBeVisible()

    // Colonne gauche ≈ 1/3, carte ≈ 2/3.
    const map = page.getByRole('region', { name: 'Carte' })
    await expect(map.locator('canvas').first()).toBeVisible()
    const box = await map.boundingBox()
    expect((box?.width ?? 0) / width).toBeGreaterThan(0.6)
    await page.screenshot({ path: `test-results/home-${width}.png` })

    await map.getByRole('link', { name: 'Ouvrir en plein écran' }).click()
    await expect(page).toHaveURL(/\/map\?.*lat=/)
    expect(errors).toEqual([])
  })
}
