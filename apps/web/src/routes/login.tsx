import type { Me } from '@makemywd/shared'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { type FormEvent, useState } from 'react'
import { ApiError, api } from '../api.ts'
import { meQuery } from '../auth.ts'
import { CursorGlyph } from '../ui/cursor/Cursor.tsx'

export function LoginPage() {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const password = String(new FormData(event.currentTarget).get('password') ?? '')
    setPending(true)
    setError(null)
    try {
      const me = await api<Me>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ password }),
      })
      queryClient.setQueryData(meQuery.queryKey, me)
      await navigate({ to: '/' })
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Connexion impossible : API injoignable.')
    } finally {
      setPending(false)
    }
  }

  return (
    <main className="grid min-h-dvh place-items-center p-4">
      <form onSubmit={onSubmit} className="w-full max-w-80 border border-line bg-panel" noValidate>
        <div className="flex items-center gap-2 border-b border-line px-3 py-2 font-mono text-sm">
          <CursorGlyph frame={7} />
          MakemyWD
        </div>
        <div className="space-y-3 p-3">
          <label className="block text-sm text-fg-dim" htmlFor="password">
            Mot de passe
          </label>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
            // biome-ignore lint/a11y/noAutofocus: écran de connexion à champ unique
            autoFocus
            className="field num"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'login-error' : undefined}
          />
          {error && (
            <p id="login-error" role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <button
            type="submit"
            className="btn btn-primary w-full justify-center"
            disabled={pending}
          >
            {pending ? 'Connexion…' : 'Se connecter'}
          </button>
        </div>
      </form>
    </main>
  )
}
