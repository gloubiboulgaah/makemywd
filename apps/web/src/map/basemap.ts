// Styles du fond de carte, écrits pour le schéma OpenMapTiles d'OpenFreeMap (ADR-002).
// Pas de `glyphs` : MapLibre dessine les libellés avec la police web IBM Plex Sans déjà chargée
// (rien ne part vers un serveur de polices). Pas de sprite : aucun pictogramme.

import { DEFAULT_ROAD_COLORS, type MapView, mixColor } from '@makemywd/shared'
import type { ExpressionSpecification, LayerSpecification, StyleSpecification } from 'maplibre-gl'

type Palette = {
  land: string
  water: string
  park: string
  wood: string
  building: string
  rail: string
  boundary: string
  roads: { motorway: string; major: string; secondary: string; minor: string; path: string }
  glow: string | null
  casing: string | null
  labelCity: string
  labelPlace: string
  labelRoad: string
  labelWater: string
  halo: string
}

const NIGHT: Palette = {
  land: '#0a0f17',
  water: '#03060b',
  park: '#0b1512',
  wood: '#0a1411',
  building: '#101826',
  rail: '#22304a',
  boundary: '#34465f',
  roads: {
    motorway: '#4d95ff',
    major: '#3b7fe6',
    secondary: '#2a62b8',
    minor: '#1b3f78',
    path: '#15294a',
  },
  glow: '#3b86f7',
  casing: null,
  labelCity: '#d0d9e5',
  labelPlace: '#93a3b8',
  labelRoad: '#7486a0',
  labelWater: '#3f5f88',
  halo: 'rgba(5, 8, 14, 0.85)',
}

const DAY: Palette = {
  land: '#eceee8',
  water: '#b4cfe2',
  park: '#d3e4c4',
  wood: '#c9dcb8',
  building: '#dcd8d0',
  rail: '#b9b4aa',
  boundary: '#9c8fa8',
  roads: {
    motorway: '#f2c66d',
    major: '#fbe7a8',
    secondary: '#ffffff',
    minor: '#ffffff',
    path: '#f6f4ef',
  },
  glow: null,
  casing: '#c8c2b5',
  labelCity: '#20252c',
  labelPlace: '#4a515b',
  labelRoad: '#5b626b',
  labelWater: '#4b7396',
  halo: 'rgba(255, 255, 255, 0.85)',
}

const FONT = ['IBM Plex Sans']
const NAME: ExpressionSpecification = [
  'coalesce',
  ['get', 'name:fr'],
  ['get', 'name:latin'],
  ['get', 'name'],
]

const cls = (...c: string[]): ExpressionSpecification => ['match', ['get', 'class'], c, true, false]
/** Largeur de route en px selon le zoom (exponentielle, comme les styles OSM usuels). */
const width = (at10: number, at18: number): ExpressionSpecification => [
  'interpolate',
  ['exponential', 1.6],
  ['zoom'],
  5,
  at10 * 0.25,
  10,
  at10,
  18,
  at18,
]

const ROADS = [
  { id: 'path', filter: cls('path', 'track'), color: 'path', w: [0.3, 1.5], minzoom: 14 },
  { id: 'minor', filter: cls('minor', 'service'), color: 'minor', w: [0.4, 9], minzoom: 11 },
  {
    id: 'secondary',
    filter: cls('secondary', 'tertiary'),
    color: 'secondary',
    w: [0.8, 13],
    minzoom: 8,
  },
  { id: 'major', filter: cls('primary', 'trunk'), color: 'major', w: [1.2, 16], minzoom: 5 },
  { id: 'motorway', filter: cls('motorway'), color: 'motorway', w: [1.6, 18], minzoom: 4 },
] as const

function layers(p: Palette): LayerSpecification[] {
  const L: LayerSpecification[] = [
    { id: 'background', type: 'background', paint: { 'background-color': p.land } },
    {
      id: 'wood',
      type: 'fill',
      source: 'basemap',
      'source-layer': 'landcover',
      filter: cls('wood', 'grass'),
      paint: { 'fill-color': p.wood },
    },
    {
      id: 'park',
      type: 'fill',
      source: 'basemap',
      'source-layer': 'park',
      paint: { 'fill-color': p.park },
    },
    {
      id: 'water',
      type: 'fill',
      source: 'basemap',
      'source-layer': 'water',
      paint: { 'fill-color': p.water },
    },
    {
      id: 'waterway',
      type: 'line',
      source: 'basemap',
      'source-layer': 'waterway',
      paint: {
        'line-color': p.water,
        'line-width': ['interpolate', ['linear'], ['zoom'], 8, 0.5, 16, 4],
      },
    },
    {
      id: 'building',
      type: 'fill',
      source: 'basemap',
      'source-layer': 'building',
      minzoom: 14,
      paint: { 'fill-color': p.building },
    },
    {
      id: 'boundary',
      type: 'line',
      source: 'basemap',
      'source-layer': 'boundary',
      filter: ['all', ['<=', ['get', 'admin_level'], 6], ['!=', ['get', 'maritime'], 1]],
      paint: { 'line-color': p.boundary, 'line-width': 1, 'line-dasharray': [3, 2] },
    },
    {
      id: 'rail',
      type: 'line',
      source: 'basemap',
      'source-layer': 'transportation',
      filter: cls('rail', 'transit'),
      minzoom: 10,
      paint: { 'line-color': p.rail, 'line-width': 1, 'line-dasharray': [2, 2] },
    },
  ]
  // Lueur Nightvision : trait large et flou sous les routes principales.
  if (p.glow) {
    L.push({
      id: 'road-glow',
      type: 'line',
      source: 'basemap',
      'source-layer': 'transportation',
      filter: cls('motorway', 'trunk', 'primary', 'secondary'),
      minzoom: 6,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': p.glow,
        'line-opacity': 0.22,
        'line-blur': 6,
        'line-width': width(6, 40),
      },
    })
  }
  for (const r of ROADS) {
    if (p.casing) {
      L.push({
        id: `road-${r.id}-casing`,
        type: 'line',
        source: 'basemap',
        'source-layer': 'transportation',
        filter: r.filter,
        minzoom: r.minzoom,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': p.casing, 'line-width': width(r.w[0] + 1, r.w[1] + 2) },
      })
    }
  }
  for (const r of ROADS) {
    L.push({
      id: `road-${r.id}`,
      type: 'line',
      source: 'basemap',
      'source-layer': 'transportation',
      filter: r.filter,
      minzoom: r.minzoom,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': p.roads[r.color], 'line-width': width(r.w[0], r.w[1]) },
    })
  }
  L.push(
    {
      id: 'label-water',
      type: 'symbol',
      source: 'basemap',
      'source-layer': 'water_name',
      layout: {
        'text-field': NAME,
        'text-font': FONT,
        'text-size': 11,
        'text-letter-spacing': 0.1,
      },
      paint: { 'text-color': p.labelWater, 'text-halo-color': p.halo, 'text-halo-width': 1 },
    },
    {
      id: 'label-road',
      type: 'symbol',
      source: 'basemap',
      'source-layer': 'transportation_name',
      minzoom: 13,
      layout: {
        'symbol-placement': 'line',
        'text-field': NAME,
        'text-font': FONT,
        'text-size': ['interpolate', ['linear'], ['zoom'], 13, 9.5, 18, 12],
        'text-letter-spacing': 0.04,
      },
      paint: { 'text-color': p.labelRoad, 'text-halo-color': p.halo, 'text-halo-width': 1 },
    },
    {
      id: 'label-district',
      type: 'symbol',
      source: 'basemap',
      'source-layer': 'place',
      minzoom: 11,
      filter: cls('suburb', 'quarter', 'neighbourhood'),
      layout: {
        'text-field': NAME,
        'text-font': FONT,
        'text-size': ['interpolate', ['linear'], ['zoom'], 11, 10, 16, 13],
        'text-transform': 'uppercase',
        'text-letter-spacing': 0.15,
        'text-max-width': 8,
      },
      paint: { 'text-color': p.labelPlace, 'text-halo-color': p.halo, 'text-halo-width': 1.2 },
    },
    {
      id: 'label-village',
      type: 'symbol',
      source: 'basemap',
      'source-layer': 'place',
      minzoom: 10,
      filter: cls('village', 'hamlet'),
      layout: {
        'text-field': NAME,
        'text-font': FONT,
        'text-size': 11,
        'text-letter-spacing': 0.05,
      },
      paint: { 'text-color': p.labelPlace, 'text-halo-color': p.halo, 'text-halo-width': 1.2 },
    },
    {
      id: 'label-city',
      type: 'symbol',
      source: 'basemap',
      'source-layer': 'place',
      filter: cls('city', 'town'),
      layout: {
        'text-field': NAME,
        'text-font': FONT,
        'text-size': [
          'interpolate',
          ['linear'],
          ['zoom'],
          5,
          ['match', ['get', 'class'], 'city', 12, 10],
          12,
          18,
        ],
        'text-transform': 'uppercase',
        'text-letter-spacing': 0.12,
        'text-max-width': 8,
      },
      paint: { 'text-color': p.labelCity, 'text-halo-color': p.halo, 'text-halo-width': 1.4 },
    },
    {
      id: 'label-country',
      type: 'symbol',
      source: 'basemap',
      'source-layer': 'place',
      maxzoom: 7,
      filter: cls('country'),
      layout: {
        'text-field': NAME,
        'text-font': FONT,
        'text-size': 13,
        'text-transform': 'uppercase',
        'text-letter-spacing': 0.2,
      },
      paint: { 'text-color': p.labelCity, 'text-halo-color': p.halo, 'text-halo-width': 1.5 },
    },
  )
  return L
}

/** Couches du tracé routier : lignes, lueur, bordures et noms de rues (pas les voies ferrées). */
export const isRoadLayer = (id: string) => id.startsWith('road-') || id === 'label-road'

/**
 * Routes recolorées à partir de la couleur principale choisie (ADR-041) : autoroutes à cette couleur,
 * les autres routes en nuances vers le fond (Nightvision) ou vers le blanc (Standard).
 */
function withRoadColor(view: MapView, p: Palette, color: string | undefined): Palette {
  if (!color || color.toLowerCase() === DEFAULT_ROAD_COLORS[view]) return p
  if (view === 'standard')
    return { ...p, roads: { ...p.roads, motorway: color, major: mixColor(color, '#ffffff', 0.55) } }
  const toward = (t: number) => mixColor(color, p.land, t)
  return {
    ...p,
    glow: color,
    roads: {
      motorway: color,
      major: toward(0.15),
      secondary: toward(0.38),
      minor: toward(0.62),
      path: toward(0.75),
    },
  }
}

export function basemapStyle(
  view: MapView,
  basemapUrl: string,
  roads = true,
  roadColor?: string,
): StyleSpecification {
  return {
    version: 8,
    sources: {
      basemap: {
        type: 'vector',
        url: basemapUrl,
        attribution:
          '<a href="https://openfreemap.org" target="_blank" rel="noreferrer">OpenFreeMap</a> © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>',
      },
    },
    layers: layers(withRoadColor(view, view === 'standard' ? DAY : NIGHT, roadColor)).map((l) =>
      !roads && isRoadLayer(l.id)
        ? { ...l, layout: { ...l.layout, visibility: 'none' as const } }
        : l,
    ),
  }
}
