import { type Palette, paletteOverrideSchema, resolvePalette } from '@makemywd/shared'
import { Hono } from 'hono'
import type { AppEnv } from '../app.ts'

// Palette réglable (ADR-041) : seules les couleurs modifiées sont enregistrées (app_setting).
export const settingsRoutes = new Hono<AppEnv>()
  .get('/palette', async (c) => {
    const { rows } = await c.var.pool.query<{ value: unknown }>(
      `SELECT value FROM app_setting WHERE key = 'palette'`,
    )
    const palette: Palette = resolvePalette(rows[0]?.value ?? {})
    return c.json(palette)
  })
  .put('/palette', async (c) => {
    const parsed = paletteOverrideSchema.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return c.json({ error: 'Palette invalide' }, 400)
    await c.var.pool.query(
      `INSERT INTO app_setting (key, value) VALUES ('palette', $1)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [JSON.stringify(parsed.data)],
    )
    return c.json(resolvePalette(parsed.data))
  })
