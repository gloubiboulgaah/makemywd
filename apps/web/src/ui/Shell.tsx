import { useQueryClient } from '@tanstack/react-query'
import { Link, Outlet, useNavigate } from '@tanstack/react-router'
import { api } from '../api.ts'

const NAV = [
  { to: '/', label: 'Accueil' },
  { to: '/map', label: 'Carte' },
  { to: '/stats', label: 'Statistiques' },
  { to: '/upload', label: 'Import' },
] as const

export function Shell() {
  const queryClient = useQueryClient()
  const navigate = useNavigate()

  async function logout() {
    await api('/api/auth/logout', { method: 'POST' })
    queryClient.clear()
    await navigate({ to: '/login' })
  }

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex h-nav shrink-0 items-stretch border-b border-line bg-panel">
        <Link
          to="/"
          className="flex items-center gap-2 border-r border-line px-3 font-mono text-sm font-medium text-fg"
        >
          <span aria-hidden className="size-2 bg-accent" />
          MakemyWD
        </Link>
        <nav aria-label="Navigation principale" className="flex items-stretch">
          {NAV.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              activeOptions={{ exact: item.to === '/' }}
              className="flex items-center border-r border-line px-4 text-sm text-fg-dim hover:text-fg data-[status=active]:bg-raise data-[status=active]:text-fg data-[status=active]:shadow-[inset_0_-1px_0_var(--color-accent)]"
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <button
          type="button"
          onClick={logout}
          className="ml-auto border-l border-line px-4 text-sm text-fg-dim hover:text-fg"
        >
          Se déconnecter
        </button>
      </header>
      <main className="flex min-h-0 flex-1 flex-col">
        <Outlet />
      </main>
    </div>
  )
}

export function EmptyPage({ title, hint }: { title: string; hint: string }) {
  return (
    <section className="p-4">
      <h1 className="text-lg font-medium">{title}</h1>
      <p className="mt-1 text-sm text-fg-dim">{hint}</p>
    </section>
  )
}
