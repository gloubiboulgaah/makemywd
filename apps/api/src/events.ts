import { EventEmitter } from 'node:events'
import type { ImportEvent } from '@makemywd/shared'
import pg from 'pg'
import { IMPORT_CHANNEL } from './import/notify.ts'

export type ImportEvents = EventEmitter<{ event: [ImportEvent] }>

/** Écoute LISTEN import_progress sur une connexion dédiée et redistribue aux clients SSE. */
export async function listenImportEvents(url: string) {
  const emitter: ImportEvents = new EventEmitter()
  emitter.setMaxListeners(100)
  let client: pg.Client | null = null
  let stopped = false

  const connect = async () => {
    client = new pg.Client({ connectionString: url })
    client.on('notification', (msg) => {
      if (msg.channel !== IMPORT_CHANNEL || !msg.payload) return
      try {
        emitter.emit('event', JSON.parse(msg.payload) as ImportEvent)
      } catch {
        // charge utile invalide : ignorée
      }
    })
    client.on('error', () => {
      if (!stopped) setTimeout(() => void connect().catch(() => undefined), 2000)
    })
    await client.connect()
    await client.query(`LISTEN ${IMPORT_CHANNEL}`)
  }
  await connect()

  return {
    emitter,
    async stop() {
      stopped = true
      await client?.end().catch(() => undefined)
    },
  }
}
