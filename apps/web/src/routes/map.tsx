import { type MapState, mapStateToFilter } from '@makemywd/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { mapMetaQuery, saveDefaults } from '../map/api.ts'
import { Inspector } from '../map/Inspector.tsx'
import { Legend } from '../map/Legend.tsx'
import {
  type Bounds,
  type Camera,
  MapCanvas,
  type MapHandle,
  type MapPick,
} from '../map/MapCanvas.tsx'
import { PlaceSearch } from '../map/PlaceSearch.tsx'
import { type Display, type Filters, SettingsPanel } from '../map/SettingsPanel.tsx'
import { usePalette } from '../settings/palette.ts'

const route = getRouteApi('/app/map')
const round = (n: number, d: number) => Math.round(n * 10 ** d) / 10 ** d
const FALLBACK: Camera = { lat: 46.6, lon: 2.4, z: 5 } // France entière, sans données

export function MapPage() {
  const meta = useQuery(mapMetaQuery)
  if (meta.isPending) return <p className="p-4 text-sm text-fg-dim">Chargement de la carte…</p>
  if (meta.isError) return <p className="p-4 text-sm text-danger">{meta.error.message}</p>
  return <MapScreen />
}

function MapScreen() {
  const meta = useQuery(mapMetaQuery).data
  const search = route.useSearch()
  const navigate = route.useNavigate()
  const queryClient = useQueryClient()
  const mapRef = useRef<MapHandle>(null)
  if (!meta) throw new Error('métadonnées absentes')

  // État effectif : URL, sinon préférences enregistrées, sinon valeurs par défaut.
  const state: MapState = { ...meta.defaults, ...search }
  const display: Display = {
    coloring: state.coloring ?? 'density',
    view: state.view ?? 'nightvision',
    labels: state.labels ?? true,
    roads: state.roads ?? true,
  }
  const filters: Filters = {
    ssid: state.ssid,
    ssidRe: state.ssidRe,
    bssid: state.bssid,
    bssidRe: state.bssidRe,
    from: state.from,
    to: state.to,
    types: state.types,
    freenet: state.freenet,
    commercial: state.commercial,
    sec: state.sec,
    cls: state.cls,
  }
  const palette = usePalette()
  const filter = { ...mapStateToFilter(state), v: meta.version }

  const [initial] = useState<Camera | Bounds>(() => {
    if (state.lat !== undefined && state.lon !== undefined)
      return { lat: state.lat, lon: state.lon, z: state.z ?? 12 }
    if (meta.bounds) {
      const [west, south, east, north] = meta.bounds
      return { west, south, east, north }
    }
    return FALLBACK
  })
  const [camera, setCamera] = useState<Camera>('lat' in initial ? initial : FALLBACK)
  const [bounds, setBounds] = useState<Bounds | null>(null)
  const [cursor, setCursor] = useState<{ lat: number; lon: number } | null>(null)
  const [pick, setPick] = useState<MapPick | null>(null)
  const [selected, setSelected] = useState<string | null>(null)

  const update = (patch: Partial<MapState>) =>
    navigate({ to: '/map', search: (prev: MapState) => ({ ...prev, ...patch }), replace: true })

  // Une nouvelle sélection réinitialise le réseau mis en évidence.
  useEffect(() => setSelected(pick?.kind === 'network' ? pick.bssid : null), [pick])

  return (
    <div className="flex min-h-0 flex-1">
      <div className="relative min-w-0 flex-1 overflow-hidden">
        <MapCanvas
          ref={mapRef}
          basemapUrl={meta.basemapUrl}
          view={display.view}
          coloring={display.coloring}
          palette={palette}
          labels={display.labels}
          roads={display.roads}
          filter={filter}
          individualZoom={meta.individualZoom}
          selected={selected}
          initial={initial}
          onMove={(c, b) => {
            setCamera(c)
            setBounds(b)
            update({ lat: round(c.lat, 5), lon: round(c.lon, 5), z: round(c.z, 2) })
          }}
          onCursor={setCursor}
          onPick={setPick}
        />
        <div className="pointer-events-none absolute inset-3 flex flex-col items-start gap-2">
          <PlaceSearch
            enabled={meta.geocoderEnabled}
            onFly={(lat, lon) => mapRef.current?.flyTo(lat, lon, Math.max(camera.z, 15))}
            onFit={(b) => mapRef.current?.fitBounds(b)}
          />
          <div className="pointer-events-auto flex flex-col border border-line-strong bg-panel">
            <button
              type="button"
              aria-label="Zoomer"
              onClick={() => mapRef.current?.zoomBy(1)}
              className="flex size-8 items-center justify-center text-lg text-fg-dim hover:bg-raise hover:text-fg"
            >
              +
            </button>
            <button
              type="button"
              aria-label="Dézoomer"
              onClick={() => mapRef.current?.zoomBy(-1)}
              className="flex size-8 items-center justify-center border-t border-line text-lg text-fg-dim hover:bg-raise hover:text-fg"
            >
              −
            </button>
          </div>
          {pick && (
            <div className="flex min-h-0 flex-1 items-start">
              <Inspector
                pick={pick}
                filter={filter}
                onSelect={setSelected}
                onClose={() => setPick(null)}
              />
            </div>
          )}
          {meta.networks === 0 && !pick && (
            <p className="pointer-events-auto border border-line-strong bg-panel px-3 py-2 text-sm">
              Aucun réseau pour l’instant. Importe un fichier depuis la page Import.
            </p>
          )}
          <div className="mt-auto">
            <Legend
              coloring={display.coloring}
              zoom={camera.z}
              lat={camera.lat}
              cursor={cursor}
              individualZoom={meta.individualZoom}
            />
          </div>
        </div>
      </div>
      <SettingsPanel
        meta={meta}
        filters={filters}
        display={display}
        bounds={bounds}
        onApply={(f) =>
          update({
            ssid: f.ssid,
            ssidRe: f.ssidRe,
            bssid: f.bssid,
            bssidRe: f.bssidRe,
            from: f.from,
            to: f.to,
            types: f.types,
            freenet: f.freenet,
            commercial: f.commercial,
            sec: f.sec,
            cls: f.cls,
          })
        }
        onDisplay={(d) => update(d)}
        onFit={(b) => mapRef.current?.fitBounds(b)}
        onSaveDefault={async () => {
          await saveDefaults({
            ...display,
            ...filters,
            lat: round(camera.lat, 5),
            lon: round(camera.lon, 5),
            z: round(camera.z, 2),
          })
          await queryClient.invalidateQueries({ queryKey: mapMetaQuery.queryKey })
        }}
      />
    </div>
  )
}
