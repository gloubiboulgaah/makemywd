import { z } from 'zod'

/** Motifs de rejet d'une ligne CSV, comptés par fichier. */
export const REJECT_REASONS = {
  missing_bssid: 'Identifiant absent',
  bad_type: 'Type inconnu',
  bad_timestamp: 'Horodatage invalide',
  missing_coords: 'Coordonnées absentes',
  zero_coords: 'Coordonnées 0,0',
  out_of_bounds: 'Coordonnées hors bornes',
  low_accuracy: 'Précision GPS insuffisante',
  bad_rssi: 'RSSI aberrant',
  truncated: 'Ligne tronquée',
} as const
export type RejectReason = keyof typeof REJECT_REASONS

export const NET_TYPES = ['wifi', 'ble', 'bt', 'gsm', 'lte', 'wcdma', 'cdma', 'nr'] as const
export type NetType = (typeof NET_TYPES)[number]
export const CELL_TYPES: readonly NetType[] = ['gsm', 'lte', 'wcdma', 'cdma', 'nr']

export const IMPORT_STATUSES = ['queued', 'parsing', 'recalc', 'done', 'error', 'deleting'] as const
export type ImportStatus = (typeof IMPORT_STATUSES)[number]

export const deviceSchema = z.object({
  format: z.string().optional(),
  appRelease: z.string().optional(),
  model: z.string().optional(),
  release: z.string().optional(),
  device: z.string().optional(),
  board: z.string().optional(),
  brand: z.string().optional(),
})
export type DeviceInfo = z.infer<typeof deviceSchema>

/** Ligne du journal des imports, telle que renvoyée par GET /api/imports. */
export type ImportFile = {
  id: number
  filename: string
  bytes: number
  device: DeviceInfo
  status: ImportStatus
  error: string | null
  progress: number
  rowsTotal: number
  rowsAccepted: number
  rowsRejected: number
  rowsDuplicate: number
  rejectsByReason: Partial<Record<RejectReason, number>>
  newNetworks: number
  updatedNetworks: number
  parseMs: number | null
  recalcMs: number | null
  rowsPerSec: number | null
  uploadedAt: string
  finishedAt: string | null
  /** Position fixe : fichier enregistré immobile à cet endroit (ADR-031). */
  fixedLat: number | null
  fixedLon: number | null
}

/** Événement de progression poussé en SSE (et via NOTIFY côté serveur). */
export type ImportEvent = Pick<
  ImportFile,
  | 'id'
  | 'status'
  | 'progress'
  | 'rowsTotal'
  | 'rowsAccepted'
  | 'rowsRejected'
  | 'rowsPerSec'
  | 'error'
> & { deleted?: boolean }

/** Position fixe d'un fichier enregistré immobile (ADR-031) ; `null` la retire. */
export const fixedPositionSchema = z
  .object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180) })
  .nullable()
export type FixedPosition = z.infer<typeof fixedPositionSchema>

/** Lit « lat, lon » (copié de la légende de la carte) ; `null` si illisible ou hors bornes. */
export function parseLatLon(text: string): { lat: number; lon: number } | null {
  const m = text.trim().match(/^(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)$/)
  if (!m) return null
  const r = fixedPositionSchema.safeParse({ lat: Number(m[1]), lon: Number(m[2]) })
  return r.success ? r.data : null
}
