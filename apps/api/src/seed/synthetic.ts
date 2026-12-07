/**
 * Générateur de CSV WiGLE 100 % synthétiques (SPEC §8) : BSSID aléatoires, trajet simulé dans une zone,
 * pré-en-tête GhostESP, et cas limites optionnels. Déterministe pour une graine donnée.
 */

export type Bbox = { minLat: number; maxLat: number; minLon: number; maxLon: number }

export type SyntheticNetwork = {
  bssid: string
  ssid: string
  auth: string
  type: 'WIFI' | 'BLE' | 'LTE'
  channel: number
  frequency: number
  lat: number
  lon: number
}

export type SyntheticOptions = {
  seed: number
  /** Points du trajet. */
  steps: number
  networks: SyntheticNetwork[]
  bbox: Bbox
  start?: Date
  edgeCases?: boolean
  device?: string
}

/** Zone de démonstration par défaut : un carré fictif de ~6 km autour du centre de Lyon. */
export const DEFAULT_BBOX: Bbox = { minLat: 45.73, maxLat: 45.78, minLon: 4.81, maxLon: 4.88 }

export function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const AUTHS = [
  '[WPA2-PSK-CCMP][ESS]',
  '[WPA2-PSK-CCMP][ESS]',
  '[WPA2-PSK-CCMP][ESS]',
  '[WPA2-PSK-CCMP][RSN-SAE-CCMP][ESS]',
  '[RSN-SAE-CCMP][ESS]',
  '[WPA-PSK-TKIP][ESS]',
  '[WEP][ESS]',
  '[ESS]',
  '[WPA2-EAP-CCMP][ESS]',
  '[OWE]',
]
const SSIDS = [
  (r: () => number) => `Livebox-${hex(r, 4).toUpperCase()}`,
  (r: () => number) => `freebox_${hex(r, 6)}`,
  (r: () => number) => `SFR_${hex(r, 4).toUpperCase()}`,
  (r: () => number) => `Bbox-${hex(r, 6).toUpperCase()}`,
  (r: () => number) => `TP-Link_${hex(r, 4).toUpperCase()}`,
  () => 'FreeWifi',
  () => 'FreeWifi_secure',
  (r: () => number) => `synth-${hex(r, 3)}`,
  (r: () => number) => `Maison ${Math.floor(r() * 90 + 10)}`,
  () => '',
]
const CHANNELS_24 = [1, 6, 11, 1, 6, 11, 3, 9]
const CHANNELS_5 = [36, 40, 44, 48, 100, 112, 149]

function hex(r: () => number, n: number) {
  let s = ''
  for (let i = 0; i < n; i++) s += Math.floor(r() * 16).toString(16)
  return s
}
const mac = (r: () => number) => Array.from({ length: 6 }, () => hex(r, 2)).join(':')

/** Réseaux synthétiques répartis dans la zone. */
export function makeNetworks(seed: number, count: number, bbox = DEFAULT_BBOX): SyntheticNetwork[] {
  const r = rng(seed)
  return Array.from({ length: count }, (_, i) => {
    const kind = r()
    const type = kind < 0.85 ? 'WIFI' : kind < 0.97 ? 'BLE' : 'LTE'
    const five = r() < 0.35
    const channel =
      type === 'WIFI' ? ((five ? CHANNELS_5 : CHANNELS_24)[Math.floor(r() * 7)] ?? 1) : 0
    return {
      bssid: type === 'LTE' ? `208_1_${1000 + i}_${Math.floor(r() * 99999)}` : mac(r),
      ssid: type === 'WIFI' ? (SSIDS[Math.floor(r() * SSIDS.length)] ?? (() => ''))(r) : '',
      auth:
        type === 'WIFI'
          ? (AUTHS[Math.floor(r() * AUTHS.length)] ?? '[ESS]')
          : type === 'BLE'
            ? 'Misc'
            : 'LTE;fr',
      type,
      channel,
      frequency: type !== 'WIFI' ? 0 : channel < 15 ? 2407 + channel * 5 : 5000 + channel * 5,
      lat: bbox.minLat + r() * (bbox.maxLat - bbox.minLat),
      lon: bbox.minLon + r() * (bbox.maxLon - bbox.minLon),
    }
  })
}

const PREHEADER = (device: string) =>
  `WigleWifi-1.6,appRelease=${device} v2.2.2,model=synthetic,release=v2.2.2,device=${device},display=NONE,board=synthetic,brand=${device},star=Sol,body=3,subBody=0`
export const HEADER =
  'MAC,SSID,AuthMode,FirstSeen,Channel,Frequency,RSSI,CurrentLatitude,CurrentLongitude,AltitudeMeters,AccuracyMeters,RCOIs,MfgrId,Type'

const csvField = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)
const fmtDate = (d: Date) => d.toISOString().slice(0, 19).replace('T', ' ')
const M_PER_DEG = 111_320

/** Génère le texte d'un fichier : un trajet en marche aléatoire qui observe les réseaux proches. */
export function generateCsv(opts: SyntheticOptions): string {
  const r = rng(opts.seed)
  const { bbox } = opts
  const crlf = opts.edgeCases ? '\r\n' : '\n'
  const lines: string[] = [PREHEADER(opts.device ?? 'GhostESP'), HEADER]
  const cosLat = Math.cos((((bbox.minLat + bbox.maxLat) / 2) * Math.PI) / 180)

  // Index spatial grossier (~200 m) pour ne tester que les réseaux voisins.
  const cell = 0.002
  const grid = new Map<string, SyntheticNetwork[]>()
  for (const n of opts.networks) {
    const k = `${Math.floor(n.lat / cell)}:${Math.floor(n.lon / cell)}`
    const list = grid.get(k)
    if (list) list.push(n)
    else grid.set(k, [n])
  }

  let lat = bbox.minLat + r() * (bbox.maxLat - bbox.minLat)
  let lon = bbox.minLon + r() * (bbox.maxLon - bbox.minLon)
  let heading = r() * Math.PI * 2
  let t = (opts.start ?? new Date(Date.UTC(2026, 0, 15, 9, 0, 0))).getTime()

  for (let s = 0; s < opts.steps; s++) {
    heading += (r() - 0.5) * 0.6
    lat += (Math.cos(heading) * 12) / M_PER_DEG
    lon += (Math.sin(heading) * 12) / (M_PER_DEG * cosLat)
    if (lat < bbox.minLat || lat > bbox.maxLat || lon < bbox.minLon || lon > bbox.maxLon) {
      heading += Math.PI
      lat = Math.min(Math.max(lat, bbox.minLat), bbox.maxLat)
      lon = Math.min(Math.max(lon, bbox.minLon), bbox.maxLon)
    }
    t += 1000
    const ci = Math.floor(lat / cell)
    const cj = Math.floor(lon / cell)
    for (let di = -1; di <= 1; di++) {
      for (let dj = -1; dj <= 1; dj++) {
        for (const n of grid.get(`${ci + di}:${cj + dj}`) ?? []) {
          const dy = (n.lat - lat) * M_PER_DEG
          const dx = (n.lon - lon) * M_PER_DEG * cosLat
          const d = Math.hypot(dx, dy)
          const range = n.type === 'LTE' ? 400 : n.type === 'BLE' ? 60 : 150
          if (d > range) continue
          const rssi = Math.round(
            Math.max(-95, -35 - 25 * Math.log10(Math.max(d, 1)) + (r() - 0.5) * 6),
          )
          lines.push(
            [
              n.bssid,
              csvField(n.ssid),
              n.auth,
              fmtDate(new Date(t)),
              n.channel,
              n.frequency,
              rssi,
              lat.toFixed(6),
              lon.toFixed(6),
              Math.round(150 + r() * 20),
              (3 + r() * 8).toFixed(1),
              '',
              '',
              n.type,
            ].join(','),
          )
        }
      }
    }
  }

  if (opts.edgeCases) {
    const at = fmtDate(new Date(t + 1000))
    lines.push(
      `02:00:5e:00:00:01,"Café, ""libre""",[ESS],${at},6,2437,-70,${lat.toFixed(6)},${lon.toFixed(6)},150,5,,,WIFI`,
      `02:00:5e:00:00:02,zero,[ESS],${at},6,2437,-70,0,0,150,5,,,WIFI`,
      `02:00:5e:00:00:03,nogps,[ESS],${at},6,2437,-70,,,150,5,,,WIFI`,
      `02:00:5e:00:00:04,imprecis,[ESS],${at},6,2437,-70,${lat.toFixed(6)},${lon.toFixed(6)},150,500,,,WIFI`,
      `02:00:5e:00:00:05,rssi,[ESS],${at},6,2437,12,${lat.toFixed(6)},${lon.toFixed(6)},150,5,,,WIFI`,
      `02:00:5e:00:00:06,tronque,[ESS],${at.slice(0, 7)}`,
    )
    return `﻿${lines.join(crlf)}` // pas de fin de ligne : dernière ligne tronquée
  }
  return `${lines.join(crlf)}${crlf}`
}
