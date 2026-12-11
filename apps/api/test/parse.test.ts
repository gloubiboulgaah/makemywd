import { Readable } from 'node:stream'
import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { type ParseEvent, parseWigleCsv } from '../src/import/parse.ts'
import { parsePreheader } from '../src/import/preheader.ts'
import { createRowValidator } from '../src/import/row.ts'

const PRE =
  'WigleWifi-1.6,appRelease=GhostESP v2.2.2,model=xiao_esp32c5,release=v2.2.2,device=GhostESP,display=NONE,board=xiao_esp32c5,brand=GhostESP,star=Sol,body=3,subBody=0'
const HEADER =
  'MAC,SSID,AuthMode,FirstSeen,Channel,Frequency,RSSI,CurrentLatitude,CurrentLongitude,AltitudeMeters,AccuracyMeters,RCOIs,MfgrId,Type'
const ROW =
  '02:00:00:aa:bb:01,synthnet_01,[WPA2-PSK][ESS],2026-01-15 09:35:04,7,2442,-77,45.75,4.85,64,6.5,,,WIFI'

async function collect(input: string | Buffer, opts = {}) {
  const events: ParseEvent[] = []
  for await (const e of parseWigleCsv(Readable.from([input]), { maxAccuracyM: 50, ...opts })) {
    events.push(e)
  }
  return {
    device: events.find((e) => e.kind === 'device'),
    rows: events.flatMap((e) => (e.kind === 'row' ? [e.row] : [])),
    rejects: events.flatMap((e) => (e.kind === 'reject' ? [e] : [])),
  }
}

describe('parsePreheader', () => {
  it('extrait les métadonnées de l’appareil', () => {
    expect(parsePreheader(PRE.split(','))).toEqual({
      format: 'WigleWifi-1.6',
      appRelease: 'GhostESP v2.2.2',
      model: 'xiao_esp32c5',
      release: 'v2.2.2',
      device: 'GhostESP',
      board: 'xiao_esp32c5',
      brand: 'GhostESP',
    })
  })
  it('renvoie null si la ligne n’est pas un pré-en-tête', () => {
    expect(parsePreheader(HEADER.split(','))).toBeNull()
  })
})

describe('createRowValidator', () => {
  const v = createRowValidator(HEADER.split(','), { maxAccuracyM: 50 })
  const fields = (over: Record<number, string> = {}) => {
    const f = ROW.split(',')
    for (const [i, val] of Object.entries(over)) f[Number(i)] = val
    return f
  }

  it('accepte une ligne valide et normalise', () => {
    expect(v(fields())).toEqual({
      bssid: '02:00:00:aa:bb:01',
      netType: 'wifi',
      ssid: 'synthnet_01',
      authMode: '[WPA2-PSK][ESS]',
      securityLevel: 3,
      seenAt: '2026-01-15T09:35:04Z',
      channel: 7,
      frequency: 2442,
      rssi: -77,
      lat: 45.75,
      lon: 4.85,
      alt: 64,
      accuracy: 6.5,
    })
  })

  it.each([
    [{ 0: '' }, 'missing_bssid'],
    [{ 13: 'ZIGBEE' }, 'bad_type'],
    [{ 3: 'hier' }, 'bad_timestamp'],
    [{ 3: '1999-01-01 00:00:00' }, 'bad_timestamp'],
    [{ 7: '' }, 'missing_coords'],
    [{ 7: '0', 8: '0' }, 'zero_coords'],
    [{ 7: '91' }, 'out_of_bounds'],
    [{ 8: '-181' }, 'out_of_bounds'],
    [{ 10: '120' }, 'low_accuracy'],
    [{ 6: '12' }, 'bad_rssi'],
    [{ 6: '-200' }, 'bad_rssi'],
    [{ 6: 'abc' }, 'bad_rssi'],
  ])('rejette %o → %s', (over, reason) => {
    expect(v(fields(over))).toEqual({ reason })
  })

  it('pas de niveau de sécurité pour les cellules ni BLE', () => {
    const r = v(fields({ 13: 'LTE', 2: 'LTE;fr' }))
    expect(r).toMatchObject({ netType: 'lte', securityLevel: null })
  })

  it('mappe les colonnes par nom, pas par position', () => {
    const shuffled = createRowValidator(
      ['Type', 'RSSI', 'MAC', 'CurrentLatitude', 'CurrentLongitude', 'FirstSeen'],
      { maxAccuracyM: 50 },
    )
    expect(
      shuffled(['BLE', '-60', 'AA:BB:CC:DD:EE:FF', '45.7', '4.8', '2026-01-15 10:00:00']),
    ).toMatchObject({ netType: 'ble', bssid: 'aa:bb:cc:dd:ee:ff', rssi: -60, ssid: null })
  })

  it('accepte une précision absente ou nulle', () => {
    expect(v(fields({ 10: '' }))).toMatchObject({ accuracy: null })
  })

  it('lit « <hidden> » et un SSID blanc comme un SSID masqué', () => {
    expect(v(fields({ 1: '<hidden>' }))).toMatchObject({ ssid: null })
    expect(v(fields({ 1: '<HIDDEN>' }))).toMatchObject({ ssid: null })
    expect(v(fields({ 1: '   ' }))).toMatchObject({ ssid: null })
    expect(v(fields({ 1: 'hidden' }))).toMatchObject({ ssid: 'hidden' })
  })
})

describe('parseWigleCsv', () => {
  it('lit pré-en-tête, BOM, CRLF et SSID entre guillemets avec virgules', async () => {
    const csv = `﻿${PRE}\r\n${HEADER}\r\n${ROW}\r\n02:00:00:aa:bb:02,"Café, wifi ""libre""",[ESS],2026-01-15 09:36:00,1,2412,-60,45.7501,4.8501,60,5,,,WIFI\r\n`
    const { device, rows, rejects } = await collect(csv)
    expect(device).toMatchObject({ kind: 'device', device: { brand: 'GhostESP' } })
    expect(rows).toHaveLength(2)
    expect(rows[1]).toMatchObject({ ssid: 'Café, wifi "libre"', securityLevel: 0 })
    expect(rejects).toHaveLength(0)
  })

  it('fonctionne sans pré-en-tête', async () => {
    const { device, rows } = await collect(`${HEADER}\n${ROW}\n`)
    expect(device).toBeUndefined()
    expect(rows).toHaveLength(1)
  })

  it('compte une dernière ligne tronquée comme rejet', async () => {
    const { rows, rejects } = await collect(
      `${PRE}\n${HEADER}\n${ROW}\n02:00:00:aa:bb:03,abc,[ESS],2026`,
    )
    expect(rows).toHaveLength(1)
    expect(rejects).toEqual([expect.objectContaining({ reason: 'truncated', line: 4 })])
  })

  it('compte une guillemet non fermée en fin de fichier comme ligne tronquée', async () => {
    const { rows, rejects } = await collect(`${HEADER}\n${ROW}\n02:00:00:aa:bb:04,"coupé`)
    expect(rows).toHaveLength(1)
    expect(rejects.map((r) => r.reason)).toEqual(['truncated'])
  })

  it('rejette avec motif et numéro de ligne', async () => {
    const bad = ROW.replace('45.75,4.85', '0,0')
    const { rejects } = await collect(`${PRE}\n${HEADER}\n${bad}\n`)
    expect(rejects).toEqual([{ kind: 'reject', line: 3, reason: 'zero_coords', raw: bad }])
  })

  it('décompresse un flux gzip', async () => {
    const { rows } = await collect(gzipSync(`${PRE}\n${HEADER}\n${ROW}\n`))
    expect(rows).toHaveLength(1)
  })

  it('refuse une décompression au-delà de la limite (bombe gzip)', async () => {
    const big = gzipSync(`${HEADER}\n${`${ROW}\n`.repeat(10_000)}`)
    await expect(collect(big, { maxDecompressedBytes: 50_000 })).rejects.toThrow(/décompress/i)
  })

  it('rejette un fichier sans colonne MAC', async () => {
    await expect(collect('foo,bar\n1,2\n')).rejects.toThrow(/en-tête/i)
  })
})
