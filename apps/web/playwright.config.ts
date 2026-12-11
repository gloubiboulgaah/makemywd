import { defineConfig, devices } from '@playwright/test'

// Prérequis : `docker compose up -d` et `pnpm dev` (réutilisé s'il tourne déjà).
// Le mot de passe de test est lu dans E2E_PASSWORD (jamais commité).
export default defineConfig({
  testDir: './e2e',
  // Base de dev : aucun import synthétique `e2e-*` ne doit y rester (voir e2e/cleanup.ts).
  globalSetup: './e2e/cleanup.ts',
  globalTeardown: './e2e/cleanup.ts',
  // Une connexion à la fois par IP (limiteur argon2, routes/auth.ts) : specs en série.
  workers: 1,
  outputDir: '../../test-results',
  reporter: [['list'], ['html', { outputFolder: '../../playwright-report', open: 'never' }]],
  use: { baseURL: 'http://127.0.0.1:5173', viewport: { width: 1440, height: 900 } },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
  ],
  webServer: {
    command: 'pnpm --dir ../.. dev',
    url: 'http://127.0.0.1:5173',
    reuseExistingServer: true,
    timeout: 60_000,
  },
})
