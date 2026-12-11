import { QueryClient } from '@tanstack/react-query'
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Outlet,
  redirect,
} from '@tanstack/react-router'
import { meQuery } from './auth.ts'
import { validateMapSearch } from './map/search.ts'
import { LoginPage } from './routes/login.tsx'
import { UploadPage } from './routes/upload.tsx'
import { validateStatsSearch } from './stats/search.ts'
import { Shell } from './ui/Shell.tsx'

export const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
})

const rootRoute = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: Outlet,
})

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  component: LoginPage,
})

/** Toutes les pages applicatives passent par ce garde : pas de session → /login. */
const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'app',
  beforeLoad: async ({ context }) => {
    const me = await context.queryClient.ensureQueryData(meQuery)
    if (!me.authenticated) throw redirect({ to: '/login' })
  },
  component: Shell,
})

const routeTree = rootRoute.addChildren([
  loginRoute,
  appRoute.addChildren([
    createRoute({
      getParentRoute: () => appRoute,
      path: '/',
      component: lazyRouteComponent(() => import('./routes/home.tsx'), 'HomePage'),
    }),
    createRoute({
      getParentRoute: () => appRoute,
      path: '/map',
      validateSearch: validateMapSearch,
      // MapLibre (~1 Mo) n'est chargé qu'en ouvrant la carte.
      component: lazyRouteComponent(() => import('./routes/map.tsx'), 'MapPage'),
    }),
    createRoute({
      getParentRoute: () => appRoute,
      path: '/stats',
      validateSearch: validateStatsSearch,
      // ECharts n'est chargé qu'en ouvrant les statistiques.
      component: lazyRouteComponent(() => import('./routes/stats.tsx'), 'StatsPage'),
    }),
    createRoute({ getParentRoute: () => appRoute, path: '/upload', component: UploadPage }),
    createRoute({
      getParentRoute: () => appRoute,
      path: '/help',
      component: lazyRouteComponent(() => import('./routes/help.tsx'), 'HelpPage'),
    }),
    createRoute({
      getParentRoute: () => appRoute,
      path: '/settings',
      component: lazyRouteComponent(() => import('./routes/settings.tsx'), 'SettingsPage'),
    }),
  ]),
])

export const router = createRouter({
  routeTree,
  context: { queryClient },
  defaultPreload: 'intent',
})

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
