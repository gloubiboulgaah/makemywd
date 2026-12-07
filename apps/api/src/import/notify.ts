import type { ImportEvent } from '@makemywd/shared'
import type pg from 'pg'

export const IMPORT_CHANNEL = 'import_progress'

/** Publie un événement de progression (NOTIFY hors transaction : visible immédiatement). */
export async function notifyImport(pool: pg.Pool, event: ImportEvent): Promise<void> {
  await pool.query('SELECT pg_notify($1, $2)', [IMPORT_CHANNEL, JSON.stringify(event)])
}
