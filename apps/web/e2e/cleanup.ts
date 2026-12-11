import type { ImportFile } from '@makemywd/shared'
import { request } from '@playwright/test'

// Les e2e tournent sur la pile de dev (base de dev) : avant et après la suite, tout import
// synthétique `e2e-*` est supprimé (réseaux et grille recalculés), même si un test a échoué.
export default async function cleanup() {
  const password = process.env.E2E_PASSWORD
  if (!password) return
  const ctx = await request.newContext({ baseURL: 'http://127.0.0.1:5173' })
  try {
    const login = await ctx.post('/api/auth/login', { data: { password } })
    if (!login.ok()) throw new Error(`Connexion e2e refusée (${login.status()})`)
    const e2eFiles = async () =>
      ((await (await ctx.get('/api/imports')).json()) as ImportFile[]).filter((f) =>
        f.filename.startsWith('e2e-'),
      )
    for (const f of await e2eFiles()) {
      if (f.status === 'done' || f.status === 'error') await ctx.delete(`/api/imports/${f.id}`)
    }
    // La suppression passe par la file de jobs : on attend qu'elle soit faite.
    for (let i = 0; i < 60 && (await e2eFiles()).length > 0; i++) {
      await new Promise((r) => setTimeout(r, 1000))
    }
    const left = await e2eFiles()
    if (left.length > 0) {
      console.warn(`Imports e2e encore présents : ${left.map((f) => f.filename).join(', ')}`)
    }
  } finally {
    await ctx.dispose()
  }
}
