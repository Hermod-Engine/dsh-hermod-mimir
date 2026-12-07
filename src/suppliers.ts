/**
 * Supplier quote adapters.
 *
 * Live LCSC/Mouser credentials are deferred, so the first adapter is a
 * deterministic simulator. It exercises the same offer shape and scenarios
 * the live adapter will return, letting the procurement UI and BOM risks be
 * tested without network access.
 */

import type { SupplierOffer } from './candidates.js'

export const SIMULATED_QUOTE_SCENARIOS = [
  'normal',
  'shortage',
  'price-spike',
  'long-lead',
  'no-offer',
] as const
export type SimulatedQuoteScenario = (typeof SIMULATED_QUOTE_SCENARIOS)[number]

export const SIMULATED_SUPPLIER = 'SIMULATED'
export const SIMULATED_QUOTES_LIBRARY_VERSION = 'mimir-simulated-quotes@0.1.0'

export interface SupplierQuoteRequest {
  mpn: string
  manufacturer: string
  quantity: number
  scenario?: SimulatedQuoteScenario
}

export interface SupplierQuoteResult {
  supplier: string
  scenario: SimulatedQuoteScenario
  quotes: SupplierOffer[]
  retrievedAt: string
  libraryVersion: string
}

export class MimirSupplierError extends Error {
  readonly code = 'MIMIR_SUPPLIER_INVALID'

  constructor(message: string) {
    super(message)
    this.name = 'MimirSupplierError'
  }
}

export function isSimulatedQuoteScenario(
  value: string,
): value is SimulatedQuoteScenario {
  return (SIMULATED_QUOTE_SCENARIOS as readonly string[]).includes(value)
}

function hash(input: string): number {
  let value = 2166136261
  for (let index = 0; index < input.length; index += 1) {
    value ^= input.charCodeAt(index)
    value = Math.imul(value, 16777619)
  }
  return value >>> 0
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

export interface SimulatedSupplierOptions {
  /** Injectable clock keeps tests and diagnostics deterministic. */
  now?: () => string
}

/**
 * Deterministic quote simulator. Price/stock/lead time are derived from a
 * stable hash of MPN + manufacturer + scenario, so the same request always
 * yields the same offer for a given scenario.
 */
export class SimulatedSupplier {
  readonly #now: () => string

  constructor(options: SimulatedSupplierOptions = {}) {
    this.#now = options.now ?? (() => new Date().toISOString())
  }

  quote(request: SupplierQuoteRequest): SupplierQuoteResult {
    const mpn = request.mpn.trim()
    const manufacturer = request.manufacturer.trim()
    if (mpn === '' || manufacturer === '') {
      throw new MimirSupplierError('quote requires a non-empty MPN and manufacturer.')
    }
    const quantity = Math.max(1, Math.floor(request.quantity))
    const scenario = request.scenario ?? 'normal'
    if (!isSimulatedQuoteScenario(scenario)) {
      throw new MimirSupplierError(`unknown simulated quote scenario ${scenario}.`)
    }
    const retrievedAt = this.#now()
    // Price comes from the component only, so scenario multipliers are
    // comparable; stock/lead variation uses the full scenario key.
    const componentSeed = hash(`${mpn}\0${manufacturer}`)
    const seed = hash(`${mpn}\0${manufacturer}\0${scenario}`)
    const basePrice = 0.5 + (componentSeed % 2000) / 100
    const stock =
      scenario === 'shortage'
        ? Math.max(0, Math.floor(quantity / 2))
        : 1000 + (seed % 4000)
    const leadTimeDays =
      scenario === 'shortage'
        ? 45 + (seed % 15)
        : scenario === 'long-lead'
          ? 90 + (seed % 30)
          : 3 + (seed % 7)
    const unitPrice =
      scenario === 'price-spike'
        ? round2(basePrice * 3)
        : scenario === 'shortage'
          ? round2(basePrice * 1.2)
          : round2(basePrice)
    const quotes: SupplierOffer[] =
      scenario === 'no-offer'
        ? []
        : [
            {
              supplier: SIMULATED_SUPPLIER,
              sku: `SIM-${seed.toString(16).toUpperCase()}`,
              stock,
              moq: 1,
              leadTimeDays,
              unitPrice,
              currency: 'CNY',
              retrievedAt,
            },
          ]
    return {
      supplier: SIMULATED_SUPPLIER,
      scenario,
      quotes,
      retrievedAt,
      libraryVersion: SIMULATED_QUOTES_LIBRARY_VERSION,
    }
  }
}
