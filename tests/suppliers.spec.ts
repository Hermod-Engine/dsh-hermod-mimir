import { describe, expect, it } from 'vitest'
import {
  MimirSupplierError,
  SIMULATED_QUOTE_SCENARIOS,
  SimulatedSupplier,
} from '../src/suppliers.js'

const NOW = '2026-12-08T00:00:00.000Z'
const REQUEST = {
  mpn: 'ESP32-S3-WROOM-1-N8R8',
  manufacturer: 'Espressif',
  quantity: 2000,
}

function supplier(): SimulatedSupplier {
  return new SimulatedSupplier({ now: () => NOW })
}

describe('simulated supplier quotes', () => {
  it('is deterministic for the same request and scenario', () => {
    const first = supplier().quote({ ...REQUEST, scenario: 'normal' })
    const second = supplier().quote({ ...REQUEST, scenario: 'normal' })

    expect(second).toEqual(first)
    expect(first).toMatchObject({
      supplier: 'SIMULATED',
      scenario: 'normal',
      retrievedAt: NOW,
      libraryVersion: 'mimir-simulated-quotes@0.1.0',
    })
    expect(first.quotes[0]).toMatchObject({
      supplier: 'SIMULATED',
      stock: expect.any(Number),
      moq: 1,
      leadTimeDays: expect.any(Number),
      unitPrice: expect.any(Number),
      currency: 'CNY',
      retrievedAt: NOW,
    })
  })

  it('models shortage, price spike, long lead and no-offer scenarios', () => {
    const normal = supplier().quote({ ...REQUEST, scenario: 'normal' })
    const shortage = supplier().quote({ ...REQUEST, scenario: 'shortage' })
    const spike = supplier().quote({ ...REQUEST, scenario: 'price-spike' })
    const longLead = supplier().quote({ ...REQUEST, scenario: 'long-lead' })
    const noOffer = supplier().quote({ ...REQUEST, scenario: 'no-offer' })

    expect(shortage.quotes[0]?.stock).toBeLessThan(REQUEST.quantity)
    expect(shortage.quotes[0]?.leadTimeDays).toBeGreaterThan(30)
    expect(shortage.quotes[0]?.unitPrice).toBeGreaterThan(normal.quotes[0]!.unitPrice!)
    expect(spike.quotes[0]?.unitPrice).toBeCloseTo(normal.quotes[0]!.unitPrice! * 3, 2)
    expect(longLead.quotes[0]?.leadTimeDays).toBeGreaterThan(30)
    expect(noOffer.quotes).toEqual([])
  })

  it('supports every declared scenario and rejects invalid input', () => {
    for (const scenario of SIMULATED_QUOTE_SCENARIOS) {
      expect(supplier().quote({ ...REQUEST, scenario }).scenario).toBe(scenario)
    }
    expect(() => supplier().quote({ ...REQUEST, mpn: ' ' })).toThrowError(
      MimirSupplierError,
    )
    expect(() =>
      supplier().quote({
        ...REQUEST,
        scenario: 'unknown' as never,
      }),
    ).toThrowError(/unknown simulated quote scenario/)
  })
})
