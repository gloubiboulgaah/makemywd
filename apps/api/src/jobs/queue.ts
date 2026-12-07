import type pg from 'pg'
import { PgBoss } from 'pg-boss'
import { httpFetcher, resolveTileTemplate, syncBuildings } from '../buildings/sync.ts'
import type { Config } from '../config.ts'
import { deleteFile, importFile, recalcFile } from '../import/importer.ts'

export const IMPORT_QUEUE = 'import'

export type ImportJob = { kind: 'import' | 'delete' | 'recalc'; fileId: number }

export type Jobs = {
  enqueue(job: ImportJob): Promise<void>
  stop(): Promise<void>
}

/**
 * File de tâches persistante (pg-boss, dans Postgres). Un redémarrage ne perd rien :
 * les jobs restent en base, et les fichiers interrompus en cours d'analyse sont remis en file
 * (leur transaction a été annulée, il n'y a donc rien à nettoyer).
 */
export async function startJobs(
  pool: pg.Pool,
  config: Pick<
    Config,
    | 'DATABASE_URL'
    | 'IMPORT_CONCURRENCY'
    | 'GPS_MAX_ACCURACY_M'
    | 'GZIP_MAX_MB'
    | 'BASEMAP_URL'
    | 'BUILDINGS_FETCH'
  >,
  opts: { work?: boolean } = {},
): Promise<Jobs> {
  const boss = new PgBoss({ connectionString: config.DATABASE_URL, max: 4 })
  boss.on('error', (e) => console.error('[jobs]', e))
  await boss.start()
  await boss.createQueue(IMPORT_QUEUE, {
    retryLimit: 0,
    expireInSeconds: 6 * 3600,
  })

  /** Bâtiments des nouvelles zones : un échec réseau n'invalide pas l'import (repris au suivant). */
  const fetchBuildings = async () => {
    try {
      const template = await resolveTileTemplate(config.BASEMAP_URL)
      const r = await syncBuildings(pool, httpFetcher(template))
      if (r.tiles || r.failed) {
        console.log(
          `[bâtiments] ${r.tiles} tuiles, ${r.buildings} bâtiments, ${r.recalculated} réseaux recalculés, ${r.failed} échecs`,
        )
      }
    } catch (e) {
      console.warn('[bâtiments]', e instanceof Error ? e.message : e)
    }
  }

  const handle = async (job: ImportJob) => {
    if (job.kind === 'import') {
      await importFile(pool, job.fileId, {
        maxAccuracyM: config.GPS_MAX_ACCURACY_M,
        maxDecompressedBytes: config.GZIP_MAX_MB * 1024 * 1024,
      })
      if (config.BUILDINGS_FETCH) await fetchBuildings()
    } else if (job.kind === 'delete') {
      await deleteFile(pool, job.fileId)
    } else {
      await recalcFile(pool, job.fileId)
    }
  }

  if (opts.work !== false) {
    await boss.work<ImportJob>(
      IMPORT_QUEUE,
      { localConcurrency: config.IMPORT_CONCURRENCY, batchSize: 1, pollingIntervalSeconds: 0.5 },
      async (jobs) => {
        for (const job of jobs) await handle(job.data)
      },
    )
    // Reprise après redémarrage : fichiers restés « en cours » → de nouveau en file.
    const { rows } = await pool.query<{ id: number }>(
      `UPDATE source_file SET status = 'queued', progress = 0
       WHERE status IN ('parsing', 'recalc') RETURNING id`,
    )
    for (const r of rows) await boss.send(IMPORT_QUEUE, { kind: 'import', fileId: r.id })
  }

  return {
    async enqueue(job) {
      await boss.send(IMPORT_QUEUE, job)
    },
    async stop() {
      await boss.stop({ graceful: true })
    },
  }
}
