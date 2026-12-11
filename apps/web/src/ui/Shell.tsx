import { useQueryClient } from '@tanstack/react-query'
import { Link, Outlet, useNavigate } from '@tanstack/react-router'
import { api } from '../api.ts'
import { CursorGlyph } from './cursor/Cursor.tsx'

const NAV = [
  { to: '/', label: 'Accueil' },
  { to: '/map', label: 'Carte' },
  { to: '/stats', label: 'Statistiques' },
  { to: '/upload', label: 'Import' },
] as const
const NAV_END = [
  { to: '/help', label: 'Aide' },
  { to: '/settings', label: 'Paramètres' },
] as const
const NAV_CLASS =
  'flex items-center border-r border-line px-4 text-sm text-fg-dim hover:text-fg data-[status=active]:bg-raise data-[status=active]:text-fg data-[status=active]:shadow-[inset_0_-1px_0_var(--color-accent)]'

export function Shell() {
  const queryClient = useQueryClient()
  const navigate = useNavigate()

  async function logout() {
    await api('/api/auth/logout', { method: 'POST' })
    queryClient.clear()
    await navigate({ to: '/login' })
  }

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex h-nav shrink-0 items-stretch border-b border-line bg-panel">
        <Link
          to="/"
          className="flex items-center gap-2 border-r border-line px-3 font-mono text-sm font-medium text-fg"
        >
          <CursorGlyph frame={7} />
          MakemyWD
        </Link>
        <nav aria-label="Navigation principale" className="flex items-stretch">
          {NAV.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              activeOptions={{ exact: item.to === '/' }}
              className={NAV_CLASS}
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <nav
          aria-label="Aide et réglages"
          className="ml-auto flex items-stretch border-l border-line"
        >
          {NAV_END.map((item) => (
            <Link key={item.to} to={item.to} className={NAV_CLASS}>
              {item.label}
            </Link>
          ))}
        </nav>
        <button type="button" onClick={logout} className="px-4 text-sm text-fg-dim hover:text-fg">
          Se déconnecter
        </button>
      </header>
      <main className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
        <Outlet />
      </main>
    </div>
  )
}
