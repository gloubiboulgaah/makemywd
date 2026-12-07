import { STATS_TABS, type StatsTab } from '@makemywd/shared'

export type StatsSearch = { tab: StatsTab }

// Séparé de la page : le routeur l'importe sans charger ECharts.
export function validateStatsSearch(raw: Record<string, unknown>): StatsSearch {
  const tab = STATS_TABS.find((t) => t === raw.tab)
  return { tab: tab ?? 'general' }
}
