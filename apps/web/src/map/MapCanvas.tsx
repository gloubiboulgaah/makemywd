import 'maplibre-gl/dist/maplibre-gl.css'
import type { Coloring, MapFilter, MapView, Palette } from '@makemywd/shared'
import type {
  FilterSpecification,
  LayerSpecification,
  MapGeoJSONFeature,
  StyleSpecification,
  VectorTileSource,
} from 'maplibre-gl'
import * as maplibregl from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { basemapStyle, isRoadLayer } from './basemap.ts'
import { fillColor } from './colorings.ts'
import { cellIdFromPolygon } from './geo.ts'

export type Camera = { lat: number; lon: number; z: number }
export type Bounds = { west: number; south: number; east: number; north: number }
export type MapPick = { kind: 'cell'; cell: string; n: number } | { kind: 'network'; bssid: string }

export type MapCanvasProps = {
  basemapUrl: string
  view: MapView
  coloring: Coloring
  palette: Palette
  labels: boolean
  roads: boolean
  filter: MapFilter
  individualZoom: number
  selected: string | null
  initial: Camera | Bounds
  onMove: (camera: Camera, bounds: Bounds) => void
  onCursor: (pos: { lat: number; lon: number } | null) => void
  onPick: (pick: MapPick | null) => void
}

export type MapHandle = {
  flyTo: (lat: number, lon: number, z?: number) => void
  fitBounds: (b: Bounds) => void
  zoomBy: (delta: number) => void
}

// Avec un bundler, MapLibre v6 a besoin de l'URL de son worker (servi par Vite, même origine).
maplibregl.setWorkerUrl(workerUrl)

const SOURCE = 'networks'
const FONT = ['IBM Plex Sans']

function tilesUrl(filter: MapFilter) {
  const qs = new URLSearchParams(filter as Record<string, string>).toString()
  return `${window.location.origin}/tiles/networks/{z}/{x}/{y}${qs ? `?${qs}` : ''}`
}

type Opts = Pick<
  MapCanvasProps,
  | 'view'
  | 'coloring'
  | 'palette'
  | 'labels'
  | 'roads'
  | 'filter'
  | 'individualZoom'
  | 'selected'
  | 'basemapUrl'
>

const selectedFilter = (bssid: string | null): FilterSpecification => [
  '==',
  ['get', 'bssid'],
  bssid ?? '',
]

function networkLayers(o: Opts): LayerSpecification[] {
  const night = o.view === 'nightvision'
  return [
    {
      // Cellules à tous les zooms : des pixels de 2 à 4 px qui s'affinent en zoomant (ADR-023).
      id: 'nw-cells',
      type: 'fill',
      source: SOURCE,
      'source-layer': 'cells',
      paint: { 'fill-color': fillColor(o.coloring, o.palette), 'fill-antialias': false },
    },
    {
      // Zoom ≥ 16 : un carré par réseau, tous de même taille, sans filet (ADR-034, 035).
      id: 'nw-squares',
      type: 'fill',
      source: SOURCE,
      'source-layer': 'squares',
      paint: { 'fill-color': fillColor(o.coloring, o.palette), 'fill-antialias': false },
    },
    // Sélection : cadre de 1 px autour du carré, à 1 px de distance, entre deux filets sombres qui le
    // détachent des carrés voisins (line-offset négatif = vers l'extérieur du polygone).
    {
      id: 'nw-selected-halo',
      type: 'line',
      source: SOURCE,
      'source-layer': 'squares',
      filter: selectedFilter(o.selected),
      layout: { 'line-join': 'miter' },
      paint: { 'line-color': night ? '#070b12' : '#ffffff', 'line-width': 3, 'line-offset': -1.5 },
    },
    {
      id: 'nw-selected',
      type: 'line',
      source: SOURCE,
      'source-layer': 'squares',
      filter: selectedFilter(o.selected),
      layout: { 'line-join': 'miter' },
      paint: { 'line-color': night ? '#ffffff' : '#000000', 'line-width': 1, 'line-offset': -1.5 },
    },
  ]
}

function labelLayer(o: Opts): LayerSpecification {
  const night = o.view === 'nightvision'
  return {
    id: 'nw-labels',
    type: 'symbol',
    source: SOURCE,
    'source-layer': 'networks',
    minzoom: o.individualZoom,
    layout: {
      visibility: o.labels ? 'visible' : 'none',
      'text-optional': true,
      'text-field': ['get', 'ssid'],
      'text-font': FONT,
      'text-size': 11,
      'text-anchor': 'left',
      'text-offset': [0.6, 0],
      'text-max-width': 14,
    },
    paint: {
      'text-color': night ? '#d6dfeb' : '#1d232b',
      'text-halo-color': night ? 'rgba(5, 8, 14, 0.9)' : 'rgba(255, 255, 255, 0.9)',
      'text-halo-width': 1.2,
    },
  }
}

/** Fond + réseaux : les carrés sous les libellés du fond, les SSID tout en haut. */
function fullStyle(o: Opts): StyleSpecification {
  const base = basemapStyle(o.view, o.basemapUrl, o.roads, o.palette.roads[o.view])
  const firstSymbol = base.layers.findIndex((l) => l.type === 'symbol')
  const at = firstSymbol < 0 ? base.layers.length : firstSymbol
  return {
    ...base,
    sources: {
      ...base.sources,
      // 256 cellules par tuile de 512 px → pixels de 2 à 4 px ; carrés par réseau dès 17 (ADR-023, 034).
      [SOURCE]: { type: 'vector', tiles: [tilesUrl(o.filter)], minzoom: 0, maxzoom: 21 },
    },
    layers: [
      ...base.layers.slice(0, at),
      ...networkLayers(o),
      ...base.layers.slice(at),
      labelLayer(o),
    ],
  }
}

function toPick(f: MapGeoJSONFeature): MapPick | null {
  if (f.sourceLayer === 'networks' || f.sourceLayer === 'squares')
    return { kind: 'network', bssid: String(f.properties.bssid) }
  if (f.geometry.type !== 'Polygon') return null
  const cell = cellIdFromPolygon(f.geometry.coordinates[0] ?? [])
  return cell ? { kind: 'cell', cell, n: Number(f.properties.n) } : null
}

export const MapCanvas = forwardRef<MapHandle, MapCanvasProps>(function MapCanvas(props, ref) {
  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<maplibregl.Map | null>(null)
  const latest = useRef(props)
  latest.current = props

  useImperativeHandle(ref, () => ({
    flyTo: (lat, lon, z) =>
      mapRef.current?.flyTo({ center: [lon, lat], zoom: z ?? mapRef.current.getZoom() }),
    fitBounds: (b) =>
      mapRef.current?.fitBounds(
        [
          [b.west, b.south],
          [b.east, b.north],
        ],
        { padding: 24, maxZoom: 17 },
      ),
    zoomBy: (d) => mapRef.current?.easeTo({ zoom: (mapRef.current?.getZoom() ?? 0) + d }),
  }))

  // Création unique ; les changements passent par les effets ci-dessous.
  useEffect(() => {
    if (!container.current) return
    const p = latest.current
    const map = new maplibregl.Map({
      container: container.current,
      style: fullStyle(p),
      ...('west' in p.initial
        ? {
            bounds: [
              [p.initial.west, p.initial.south],
              [p.initial.east, p.initial.north],
            ] as [[number, number], [number, number]],
            fitBoundsOptions: { padding: 24, maxZoom: 15 },
          }
        : { center: [p.initial.lon, p.initial.lat] as [number, number], zoom: p.initial.z }),
      maxZoom: 21,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      attributionControl: { compact: true },
      cancelPendingTileRequestsWhileZooming: true,
    })
    map.touchZoomRotate.disableRotation()
    mapRef.current = map

    const emitMove = () => {
      const c = map.getCenter()
      const b = map.getBounds()
      latest.current.onMove(
        { lat: c.lat, lon: c.lng, z: map.getZoom() },
        { west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth() },
      )
    }
    map.on('load', emitMove)
    map.on('moveend', emitMove)

    // Un SSID cliqué ouvre sa fiche ; sinon le carré ou la cellule sous le point visé, au pixel près
    // (les carrés se touchent, le centre du curseur montre ce qui sera choisi).
    const layers = ['nw-labels', 'nw-squares', 'nw-cells']
    const hitAt = (p: maplibregl.Point) => map.queryRenderedFeatures(p, { layers })[0]
    map.on('mousemove', (e) => {
      latest.current.onCursor({ lat: e.lngLat.lat, lon: e.lngLat.lng })
      // Lu par le curseur dessiné (ui/cursor/Cursor.tsx) : viseur sur un réseau ou une cellule.
      if (hitAt(e.point)) map.getCanvas().dataset.cursor = 'hover'
      else delete map.getCanvas().dataset.cursor
    })
    map.on('mouseout', () => latest.current.onCursor(null))
    map.on('click', (e) => {
      const f = hitAt(e.point)
      latest.current.onPick(f ? toPick(f) : null)
    })
    return () => {
      map.remove()
      mapRef.current = null
    }
  }, [])

  const { view, basemapUrl, coloring, palette, labels, roads, filter, selected } = props
  const tiles = tilesUrl(filter)
  const roadColor = palette.roads[view]

  // Changement de fond ou de couleur des routes : diff de style, la source des réseaux est conservée.
  const shownBase = useRef(`${view}|${basemapUrl}|${roadColor}`)
  useEffect(() => {
    const map = mapRef.current
    const key = `${view}|${basemapUrl}|${roadColor}`
    if (!map || key === shownBase.current) return
    shownBase.current = key
    map.setStyle(fullStyle(latest.current))
  }, [view, basemapUrl, roadColor])

  useEffect(() => {
    const map = mapRef.current
    if (!map?.getLayer('nw-cells')) return
    for (const id of ['nw-cells', 'nw-squares'])
      map.setPaintProperty(id, 'fill-color', fillColor(coloring, palette))
  }, [coloring, palette])

  useEffect(() => {
    const map = mapRef.current
    if (map?.getLayer('nw-labels'))
      map.setLayoutProperty('nw-labels', 'visibility', labels ? 'visible' : 'none')
  }, [labels])

  // Routes : bascule de visibilité sans recharger le style (le style neuf les crée déjà masquées).
  useEffect(() => {
    const map = mapRef.current
    if (!map?.isStyleLoaded()) return
    for (const l of map.getStyle().layers)
      if (isRoadLayer(l.id)) map.setLayoutProperty(l.id, 'visibility', roads ? 'visible' : 'none')
  }, [roads])

  useEffect(() => {
    const src = mapRef.current?.getSource<VectorTileSource>(SOURCE)
    src?.setTiles([tiles])
  }, [tiles])

  useEffect(() => {
    const map = mapRef.current
    if (!map?.getLayer('nw-selected')) return
    for (const id of ['nw-selected-halo', 'nw-selected'])
      map.setFilter(id, selectedFilter(selected))
  }, [selected])

  return (
    <div className="absolute inset-0">
      {/* MapLibre impose position: relative à son conteneur : il remplit ce cadre positionné. */}
      <div
        ref={container}
        className="h-full w-full"
        role="application"
        aria-label="Carte des réseaux"
      />
    </div>
  )
})
