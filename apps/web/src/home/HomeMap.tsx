import { type MapMeta, mapStateToFilter } from '@makemywd/shared'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import { mapMetaQuery } from '../map/api.ts'
import { Legend } from '../map/Legend.tsx'
import { type Bounds, type Camera, MapCanvas } from '../map/MapCanvas.tsx'
import { usePalette } from '../settings/palette.ts'

const FALLBACK: Camera = { lat: 46.6, lon: 2.4, z: 5 }
const round = (n: number, d: number) => Math.round(n * 10 ** d) / 10 ** d

/** Carte compacte de l'accueil : même composant que /map, préférences enregistrées, sans panneau. */
export function HomeMap() {
  const meta = useQuery(mapMetaQuery)
  if (meta.isPending) return <p className="p-3 text-sm text-fg-dim">Chargement de la carte…</p>
  if (meta.isError) return <p className="p-3 text-sm text-danger">{meta.error.message}</p>
  return <CompactMap meta={meta.data} />
}

function CompactMap({ meta }: { meta: MapMeta }) {
  const d = meta.defaults
  const [initial] = useState<Camera | Bounds>(() => {
    if (meta.bounds) {
      const [west, south, east, north] = meta.bounds
      return { west, south, east, north }
    }
    return FALLBACK
  })
  const [camera, setCamera] = useState<Camera>('lat' in initial ? initial : FALLBACK)
  const coloring = d.coloring ?? 'density'
  const palette = usePalette()

  return (
    <div className="relative h-full min-h-80 overflow-hidden">
      <MapCanvas
        basemapUrl={meta.basemapUrl}
        view={d.view ?? 'nightvision'}
        coloring={coloring}
        palette={palette}
        labels={d.labels ?? true}
        roads={d.roads ?? true}
        filter={{ ...mapStateToFilter(d), v: meta.version }}
        individualZoom={meta.individualZoom}
        selected={null}
        initial={initial}
        onMove={setCamera}
        onCursor={() => {}}
        onPick={() => {}}
      />
      <div className="pointer-events-none absolute inset-3 flex flex-col items-end justify-between">
        <Link
          to="/map"
          search={{ lat: round(camera.lat, 5), lon: round(camera.lon, 5), z: round(camera.z, 2) }}
          className="btn pointer-events-auto bg-panel"
        >
          Ouvrir en plein écran
        </Link>
        <div className="self-start">
          <Legend
            coloring={coloring}
            zoom={camera.z}
            lat={camera.lat}
            cursor={null}
            individualZoom={meta.individualZoom}
          />
        </div>
      </div>
    </div>
  )
}
