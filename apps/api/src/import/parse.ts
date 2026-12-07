import type { Readable } from 'node:stream'
import { createGunzip } from 'node:zlib'
import type { DeviceInfo, RejectReason } from '@makemywd/shared'
import { parse } from 'csv-parse'
import { parsePreheader } from './preheader.ts'
import { createRowValidator, type ObservationRow } from './row.ts'

export type ParseEvent =
  | { kind: 'device'; device: DeviceInfo }
  | { kind: 'row'; line: number; row: ObservationRow }
  | { kind: 'reject'; line: number; reason: RejectReason; raw: string }

export type ParseOptions = {
  maxAccuracyM: number
  /** Octets décompressés maximum (anti bombe gzip). */
  maxDecompressedBytes?: number
  /** Appelé avec le nombre d'octets lus du fichier source (compressé), pour la progression. */
  onBytes?: (bytes: number) => void
}

const GZIP_MAGIC = [0x1f, 0x8b]

/** Attend `drain`, ou la fermeture du flux (sinon un flux détruit bloquerait l'écrivain). */
const waitDrain = (stream: NodeJS.WritableStream & NodeJS.EventEmitter) =>
  new Promise<void>((resolve) => {
    const done = () => {
      stream.off('drain', done)
      stream.off('close', done)
      resolve()
    }
    stream.once('drain', done)
    stream.once('close', done)
  })

/** Prépare le flux texte : détecte gzip par les octets magiques et borne la décompression. */
async function* textChunks(input: Readable, opts: ParseOptions): AsyncGenerator<Buffer> {
  const source = input[Symbol.asyncIterator]()
  const first = await source.next()
  if (first.done) throw new Error('Fichier vide')
  const head = Buffer.from(first.value)
  let read = 0
  async function* raw() {
    read += head.length
    opts.onBytes?.(read)
    yield head
    for (;;) {
      const next = await source.next()
      if (next.done) return
      const chunk = Buffer.from(next.value)
      read += chunk.length
      opts.onBytes?.(read)
      yield chunk
    }
  }

  if (head[0] !== GZIP_MAGIC[0] || head[1] !== GZIP_MAGIC[1]) {
    yield* raw()
    return
  }
  const limit = opts.maxDecompressedBytes ?? Number.POSITIVE_INFINITY
  const gunzip = createGunzip()
  const feed = (async () => {
    try {
      for await (const chunk of raw()) {
        if (gunzip.destroyed) return
        if (!gunzip.write(chunk)) await waitDrain(gunzip)
      }
      gunzip.end()
    } catch (e) {
      gunzip.destroy(e as Error)
    }
  })()
  let out = 0
  try {
    for await (const chunk of gunzip as AsyncIterable<Buffer>) {
      out += chunk.length
      if (out > limit) throw new Error(`Décompression au-delà de la limite (${limit} octets)`)
      yield chunk
    }
  } finally {
    gunzip.destroy()
    await feed
  }
}

/**
 * Parse en flux un CSV WiGLE (1.6 et variantes) : pré-en-tête optionnel, en-tête mappé par nom,
 * BOM, CRLF, champs entre guillemets, `.gz`. Émet l'appareil, les lignes valides et les rejets.
 */
export async function* parseWigleCsv(
  input: Readable,
  opts: ParseOptions,
): AsyncGenerator<ParseEvent> {
  const parser = parse({
    bom: true,
    relax_column_count: true,
    relax_quotes: true,
    skip_empty_lines: true,
    info: true,
    raw: true,
  })
  const feed = (async () => {
    try {
      for await (const chunk of textChunks(input, opts)) {
        if (parser.destroyed) return
        if (!parser.write(chunk)) await waitDrain(parser)
      }
      parser.end()
    } catch (e) {
      parser.destroy(e as Error)
    }
  })()

  let validate: ReturnType<typeof createRowValidator> | null = null
  let first = true
  try {
    for await (const rec of parser as AsyncIterable<{
      record: string[]
      info: { lines: number }
      raw: string
    }>) {
      const { record, info } = rec
      if (first) {
        first = false
        const device = parsePreheader(record)
        if (device) {
          yield { kind: 'device', device }
          continue
        }
      }
      if (!validate) {
        if (!record.some((h) => h.trim().toUpperCase() === 'MAC')) {
          throw new Error('En-tête CSV invalide : colonne MAC absente')
        }
        validate = createRowValidator(record, { maxAccuracyM: opts.maxAccuracyM })
        continue
      }
      const result = validate(record)
      if ('reason' in result) {
        yield {
          kind: 'reject',
          line: info.lines,
          reason: result.reason,
          raw: rec.raw.replace(/\r?\n$/, ''),
        }
      } else {
        yield { kind: 'row', line: info.lines, row: result }
      }
    }
  } catch (e) {
    const err = e as { code?: string; lines?: number }
    // Fin de fichier au milieu d'un champ entre guillemets : dernière ligne tronquée.
    if (err.code !== 'CSV_QUOTE_NOT_CLOSED' || !validate) throw e
    yield { kind: 'reject', line: err.lines ?? 0, reason: 'truncated', raw: '' }
  } finally {
    parser.destroy()
    await feed
  }
}
