import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // Base de test dédiée (créée par docker/initdb), jamais la base de dev.
    env: { NODE_ENV: 'test' },
    fileParallelism: false,
    globalSetup: ['./test/global-setup.ts'],
  },
})
