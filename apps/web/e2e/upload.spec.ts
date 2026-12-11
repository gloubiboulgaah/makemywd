import { expect, test } from '@playwright/test'
import { DEFAULT_BBOX, generateCsv, makeNetworks } from '../../api/src/seed/synthetic.ts'

const password = process.env.E2E_PASSWORD ?? ''

test('importe 3 fichiers synthétiques en parallèle puis en supprime un', async ({ page }) => {
  test.skip(!password, 'E2E_PASSWORD non défini')
  test.setTimeout(120_000)
  const seed = Date.now() % 1_000_000 // graine unique : évite le refus « déjà importé » entre deux runs
  const networks = makeNetworks(seed, 600, DEFAULT_BBOX)
  const files = [1, 2, 3].map((i) => ({
    name: `e2e-${seed}-${i}.csv`,
    mimeType: 'text/csv',
    buffer: Buffer.from(
      generateCsv({
        seed: seed + i,
        steps: 1500,
        networks,
        bbox: DEFAULT_BBOX,
        edgeCases: i === 1,
      }),
    ),
  }))

  await page.goto('/login')
  await page.getByLabel('Mot de passe').fill(password)
  await page.getByRole('button', { name: 'Se connecter' }).click()
  await page.getByRole('link', { name: 'Import' }).click()

  await page.getByTestId('file-input').setInputFiles(files)
  for (const f of files) {
    await expect(page.locator(`li[aria-label="${f.name}"]`)).toBeVisible()
  }
  await page.screenshot({ path: '../../test-results/upload-progress.png' })
  for (const f of files) {
    const card = page.locator(`li[aria-label="${f.name}"]`)
    await expect.poll(() => card.getAttribute('data-state'), { timeout: 90_000 }).toBe('done')
  }
  await page.screenshot({ path: '../../test-results/upload-done.png', fullPage: true })

  const log = page.getByRole('region', { name: /Journal des imports/ })

  // Œil : masque le fichier sur la carte, puis le réaffiche (ADR-040).
  const eye = log.getByRole('button', { name: `Masquer ${files[0]?.name} sur la carte` })
  await eye.click()
  const shown = log.getByRole('button', { name: `Afficher ${files[0]?.name} sur la carte` })
  await expect(shown).toHaveAttribute('aria-pressed', 'true')
  await shown.click()
  await expect(eye).toHaveAttribute('aria-pressed', 'false')

  const row = log.getByRole('row').filter({ hasText: files[1]?.name ?? '' })
  await expect(row).toBeVisible()
  await row.getByRole('button', { name: 'Supprimer' }).click()
  await expect(page.getByRole('alertdialog')).toBeVisible()
  await page.screenshot({ path: '../../test-results/upload-delete.png' })
  await page.getByRole('button', { name: 'Supprimer le fichier' }).click()
  await expect(row).toHaveCount(0, { timeout: 30_000 })
})
