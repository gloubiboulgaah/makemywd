import type { GeocodeResult } from '@makemywd/shared'
import { useState } from 'react'
import { geocode } from './api.ts'
import { parseLatLon } from './geo.ts'
import type { Bounds } from './MapCanvas.tsx'

type Props = {
  enabled: boolean
  onFly: (lat: number, lon: number) => void
  onFit: (b: Bounds) => void
}

/** Recherche de lieu (Nominatim via l'API, si activé) ou de coordonnées « lat, lon » (toujours local). */
export function PlaceSearch({ enabled, onFly, onFit }: Props) {
  const [q, setQ] = useState('')
  const [results, setResults] = useState<GeocodeResult[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  function go(r: GeocodeResult) {
    if (r.bbox) onFit({ west: r.bbox[0], south: r.bbox[1], east: r.bbox[2], north: r.bbox[3] })
    else onFly(r.lat, r.lon)
    setResults(null)
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    const ll = parseLatLon(q)
    if (ll) {
      onFly(ll.lat, ll.lon)
      return
    }
    if (!enabled) {
      setError('Recherche d’adresse désactivée : saisis des coordonnées, par exemple 45.76, 4.84.')
      return
    }
    setBusy(true)
    try {
      const list = await geocode(q)
      setResults(list)
      if (list.length === 0) setError('Aucun lieu trouvé.')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="pointer-events-auto w-80 max-w-[calc(100vw-2rem)]">
      <search>
        <form onSubmit={submit} className="flex">
          <input
            className="field h-9 border-line-strong bg-panel"
            value={q}
            onChange={(e) => {
              setQ(e.target.value)
              setResults(null)
              setError(null)
            }}
            placeholder={enabled ? 'Adresse, lieu ou coordonnées' : 'Coordonnées : lat, lon'}
            aria-label="Rechercher un lieu"
            aria-describedby={enabled ? 'geocoder-note' : undefined}
          />
          <button
            type="submit"
            className="btn h-9 border-l-0"
            disabled={busy || !q.trim()}
            aria-label="Rechercher"
          >
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden>
              <circle cx="6" cy="6" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
              <path d="M9.5 9.5 13 13" stroke="currentColor" strokeWidth="1.5" />
            </svg>
          </button>
        </form>
      </search>
      {enabled && (
        <p
          id="geocoder-note"
          className="border border-t-0 border-line bg-panel/90 px-2 py-1 text-xs text-fg-dim"
        >
          Les recherches d’adresse partent vers Nominatim (OpenStreetMap), un service externe.
        </p>
      )}
      {(results?.length || error) && (
        <div className="border border-t-0 border-line-strong bg-panel">
          {error && <p className="px-2 py-2 text-xs text-fg-dim">{error}</p>}
          {results && results.length > 0 && (
            <>
              <ul>
                {results.map((r) => (
                  <li key={`${r.lat},${r.lon},${r.label}`}>
                    <button
                      type="button"
                      onClick={() => go(r)}
                      className="w-full border-b border-line px-2 py-1.5 text-left text-sm hover:bg-raise focus-visible:bg-raise"
                    >
                      {r.label}
                    </button>
                  </li>
                ))}
              </ul>
              <p className="px-2 py-1 text-xs text-fg-faint">
                Résultats de Nominatim, service externe.
              </p>
            </>
          )}
        </div>
      )}
    </div>
  )
}
