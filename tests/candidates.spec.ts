import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  CandidateStore,
  MimirCandidateError,
  candidateFromBomRow,
  selectionTypesCompatible,
} from '../src/candidates.js'

const CANDIDATE_PATH = fileURLToPath(new URL('../knowledge/candidates.json', import.meta.url))

function store(): CandidateStore {
  return new CandidateStore({ path: CANDIDATE_PATH })
}

describe('candidate pool', () => {
  it('filters by selection type and matches ancestor/descendant types', () => {
    const mcu = store().search({ selectionType: 'compute.mcu' })
    expect(mcu.candidates.map((candidate) => candidate.mpn)).toEqual([
      'ESP32-S3-WROOM-1-N8R8',
      'RP2040',
    ])

    const refined = store().search({ selectionType: 'sense.temperature.i2c' })
    expect(refined.candidates.map((candidate) => candidate.mpn)).toEqual([
      'SHT40-AD1B-R2',
      'DS18B20',
      'TMP117',
    ])

    expect(selectionTypesCompatible('sensor.temperature', 'sensor.temperature.i2c')).toBe(true)
    expect(selectionTypesCompatible('sensor.temperature', 'sensor.humidity')).toBe(false)
  })

  it('covers every built-in selection type for cold-start onboarding', () => {
    const required = [
      'power.input',
      'power.protection',
      'power.regulation',
      'power.distribution',
      'compute.mcu',
      'compute.soc',
      'sense.environment',
      'sense.temperature',
      'sense.temperature.i2c',
      'sense.humidity',
      'sense.imu',
      'interface.usb',
      'interface.uart',
      'interface.i2c',
      'interface.display',
      'mechanical.enclosure',
      'mechanical.mount',
      'mechanical.fastener',
      'firmware.application',
      'firmware.driver',
    ]
    const pool = store()
    for (const selectionType of required) {
      const result = pool.search({ selectionType })
      expect(result.count, selectionType).toBeGreaterThan(0)
    }
  })

  it('searches by text and exact MPN with a clamped limit', () => {
    const byText = store().search({ text: 'usb' })
    expect(byText.candidates.map((candidate) => candidate.mpn)).toEqual([
      'TYPE-C-31-M-12',
      'CH340C',
    ])

    const byMpn = store().search({ mpn: 'rp2040' })
    expect(byMpn.count).toBe(1)
    expect(byMpn.candidates[0]?.manufacturer).toBe('Raspberry Pi')

    expect(store().search({ limit: 0 }).count).toBe(1)
  })

  it('merges locked contract BOM rows first and dedupes by MPN', () => {
    const result = store().search(
      { selectionType: 'compute.mcu' },
      [
        {
          mpn: 'ESP32-S3-WROOM-1-N8R8',
          manufacturer: 'Espressif',
          quantity: 2,
          supplier: 'LCSC',
          unitPrice: 17.9,
          currency: 'CNY',
        },
        { mpn: 'CUSTOM-MCU', manufacturer: 'Acme', quantity: 1 },
        { quantity: 4 },
      ],
    )

    expect(result.contractBomRows).toBe(2)
    expect(result.candidates.slice(0, 2).map((candidate) => candidate.source)).toEqual([
      'contract-bom',
      'contract-bom',
    ])
    const esp = result.candidates.find((candidate) => candidate.mpn === 'ESP32-S3-WROOM-1-N8R8')
    expect(esp?.source).toBe('contract-bom')
    expect(esp?.offers[0]).toMatchObject({ supplier: 'LCSC', unitPrice: 17.9 })
    expect(result.candidates.filter((candidate) => candidate.mpn.includes('ESP32'))).toHaveLength(1)
  })

  it('converts BOM rows and rejects malformed candidate files', () => {
    expect(
      candidateFromBomRow({ mpn: ' X1 ', manufacturer: 'Acme', quantity: '3' }, 2),
    ).toMatchObject({
      id: 'bom_2_X1',
      mpn: 'X1',
      manufacturer: 'Acme',
      source: 'contract-bom',
      tier: 'A',
    })
    expect(candidateFromBomRow({ manufacturer: 'Acme' }, 0)).toBeUndefined()

    const dir = mkdtempSync(join(tmpdir(), 'mimir-candidates-'))
    const path = join(dir, 'bad.json')
    writeFileSync(path, JSON.stringify({ version: 'x', candidates: [{ mpn: 'X' }] }), 'utf8')
    expect(() => new CandidateStore({ path }).search({})).toThrowError(MimirCandidateError)
  })
})
