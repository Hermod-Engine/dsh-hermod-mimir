/**
 * Component candidate pool for the design tree's sourcing stage.
 *
 * Candidates come from two places: Mimir's local, source-attributed cache
 * (LCSC-first in production) and the engineering contract's locked BOM. The
 * contract BOM always wins on an MPN/manufacturer collision; Mimir may only
 * add alternates or offers, never silently replace a locked selection.
 */

import { existsSync, readFileSync } from 'node:fs'
import type { Confidence, Tier } from './contracts.js'

export const CANDIDATE_SOURCES = ['lcsc', 'contract-bom', 'manual', 'forum'] as const
export type CandidateSource = (typeof CANDIDATE_SOURCES)[number]

export interface CandidatePort {
  id: string
  kind: 'power' | 'data' | 'mechanical'
  direction: 'in' | 'out' | 'bidir'
  label?: string
}

export interface SupplierOffer {
  supplier: string
  sku?: string
  stock?: number
  moq?: number
  leadTimeDays?: number
  unitPrice?: number
  currency?: string
  url?: string
  retrievedAt?: string
}

export interface CandidateEvidence {
  kind: 'datasheet' | 'distributor' | 'forum' | 'manual'
  url?: string
  retrievedAt?: string
  license?: string
  note?: string
}

/** One purchasable component card returned by the candidate pool. */
export interface ComponentCandidate {
  id: string
  mpn: string
  manufacturer: string
  description?: string
  selectionTypes: string[]
  attributes: Record<string, string | number | boolean>
  ports: CandidatePort[]
  offers: SupplierOffer[]
  evidence: CandidateEvidence[]
  tier: Tier
  confidence: Confidence
  source: CandidateSource
}

/** A normalized contract BOM row; Mimir never mutates it. */
export interface ContractBomRow {
  mpn?: unknown
  manufacturer?: unknown
  quantity?: unknown
  refDes?: unknown
  supplier?: unknown
  unitPrice?: unknown
  currency?: unknown
  [key: string]: unknown
}

export interface CandidateQuery {
  /** Requested selection type; ancestor/descendant types match. */
  selectionType?: string
  /** Case-insensitive substring across MPN, manufacturer, description. */
  text?: string
  /** Exact MPN match, case-insensitive. */
  mpn?: string
  /** Upper bound; defaults to 20 and is clamped to 100. */
  limit?: number
}

export interface CandidateSearchResult {
  candidates: ComponentCandidate[]
  count: number
  /** Number of locked rows merged from the contract BOM. */
  contractBomRows: number
  libraryVersion: string
}

interface CandidateFile {
  version: string
  candidates: ComponentCandidate[]
}

export class MimirCandidateError extends Error {
  readonly code = 'MIMIR_CANDIDATES_INVALID'

  constructor(message: string) {
    super(message)
    this.name = 'MimirCandidateError'
  }
}

const CONFIDENCE_RANK: Record<Confidence, number> = { high: 0, medium: 1, low: 2 }
const LIBRARY_VERSION = 'mimir-candidates@0.1.0'
const DEFAULT_LIMIT = 20
const MAX_LIMIT = 100

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isPort(value: unknown): value is CandidatePort {
  if (!isRecord(value)) return false
  return (
    typeof value.id === 'string' &&
    (value.kind === 'power' || value.kind === 'data' || value.kind === 'mechanical') &&
    (value.direction === 'in' || value.direction === 'out' || value.direction === 'bidir') &&
    (value.label === undefined || typeof value.label === 'string')
  )
}

function isOffer(value: unknown): value is SupplierOffer {
  if (!isRecord(value)) return false
  return (
    typeof value.supplier === 'string' &&
    (value.sku === undefined || typeof value.sku === 'string') &&
    (value.stock === undefined || typeof value.stock === 'number') &&
    (value.moq === undefined || typeof value.moq === 'number') &&
    (value.leadTimeDays === undefined || typeof value.leadTimeDays === 'number') &&
    (value.unitPrice === undefined || typeof value.unitPrice === 'number') &&
    (value.currency === undefined || typeof value.currency === 'string') &&
    (value.url === undefined || typeof value.url === 'string') &&
    (value.retrievedAt === undefined || typeof value.retrievedAt === 'string')
  )
}

function isEvidence(value: unknown): value is CandidateEvidence {
  if (!isRecord(value)) return false
  return (
    (value.kind === 'datasheet' ||
      value.kind === 'distributor' ||
      value.kind === 'forum' ||
      value.kind === 'manual') &&
    (value.url === undefined || typeof value.url === 'string') &&
    (value.retrievedAt === undefined || typeof value.retrievedAt === 'string') &&
    (value.license === undefined || typeof value.license === 'string') &&
    (value.note === undefined || typeof value.note === 'string')
  )
}

export function isComponentCandidate(value: unknown): value is ComponentCandidate {
  if (!isRecord(value)) return false
  return (
    typeof value.id === 'string' &&
    typeof value.mpn === 'string' &&
    value.mpn.trim().length > 0 &&
    typeof value.manufacturer === 'string' &&
    (value.description === undefined || typeof value.description === 'string') &&
    Array.isArray(value.selectionTypes) &&
    value.selectionTypes.every((type) => typeof type === 'string') &&
    isRecord(value.attributes) &&
    Array.isArray(value.ports) &&
    value.ports.every(isPort) &&
    Array.isArray(value.offers) &&
    value.offers.every(isOffer) &&
    Array.isArray(value.evidence) &&
    value.evidence.every(isEvidence) &&
    (value.tier === 'S' || value.tier === 'A' || value.tier === 'P' || value.tier === 'B') &&
    (value.confidence === 'low' || value.confidence === 'medium' || value.confidence === 'high') &&
    (CANDIDATE_SOURCES as readonly string[]).includes(String(value.source))
  )
}

function normalizeType(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9.]+/g, '.')
    .replace(/\.+/g, '.')
    .replace(/^\.|\.$/g, '')
}

/** True when two dotted selection types are equal or one extends the other. */
export function selectionTypesCompatible(left: string, right: string): boolean {
  const a = normalizeType(left)
  const b = normalizeType(right)
  if (a === '' || b === '') return false
  return a === b || a.startsWith(`${b}.`) || b.startsWith(`${a}.`)
}

function parseCandidateFile(raw: unknown, path: string): ComponentCandidate[] {
  if (!isRecord(raw) || typeof raw.version !== 'string' || !Array.isArray(raw.candidates)) {
    throw new MimirCandidateError(`${path} must contain {version, candidates[]}.`)
  }
  const candidates: ComponentCandidate[] = []
  for (const entry of raw.candidates) {
    if (!isComponentCandidate(entry)) {
      throw new MimirCandidateError(`${path} contains an invalid candidate entry.`)
    }
    candidates.push(entry)
  }
  return candidates
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined
}

function asNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : undefined
  }
  return undefined
}

/** Convert one locked contract BOM row into a candidate card. */
export function candidateFromBomRow(row: ContractBomRow, index: number): ComponentCandidate | undefined {
  const mpn = asString(row.mpn)
  if (mpn === undefined) return undefined
  const manufacturer = asString(row.manufacturer) ?? '未知厂商'
  const supplier = asString(row.supplier)
  const unitPrice = asNumber(row.unitPrice)
  const currency = asString(row.currency)
  return {
    id: `bom_${index}_${mpn}`,
    mpn,
    manufacturer,
    ...(asString(row.description) === undefined
      ? {}
      : { description: asString(row.description) }),
    selectionTypes: [],
    attributes: {},
    ports: [],
    offers:
      supplier === undefined
        ? []
        : [
            {
              supplier,
              ...(unitPrice === undefined ? {} : { unitPrice }),
              ...(currency === undefined ? {} : { currency }),
            },
          ],
    evidence: [{ kind: 'manual', note: '契约 BOM 锁定行' }],
    tier: 'A',
    confidence: 'high',
    source: 'contract-bom',
  }
}

export interface CandidateStoreOptions {
  path?: string
}

/** Loads the LCSC-first candidate cache and answers deterministic queries. */
export class CandidateStore {
  readonly #path: string | undefined
  #candidates: ComponentCandidate[] | undefined

  constructor(options: CandidateStoreOptions = {}) {
    this.#path = options.path
  }

  #load(): ComponentCandidate[] {
    if (this.#candidates !== undefined) return this.#candidates
    if (this.#path === undefined || !existsSync(this.#path)) {
      this.#candidates = []
      return this.#candidates
    }
    let raw: unknown
    try {
      raw = JSON.parse(readFileSync(this.#path, 'utf8'))
    } catch (error) {
      throw new MimirCandidateError(
        `Candidate pool ${this.#path} is not readable JSON: ${
          error instanceof Error ? error.message : String(error)
        }`,
      )
    }
    this.#candidates = parseCandidateFile(raw, this.#path)
    return this.#candidates
  }

  search(query: CandidateQuery, bom: readonly ContractBomRow[] = []): CandidateSearchResult {
    const limit = Math.min(
      MAX_LIMIT,
      Math.max(1, Math.floor(query.limit ?? DEFAULT_LIMIT)),
    )
    const text = query.text?.trim().toLowerCase()
    const mpn = query.mpn?.trim().toLowerCase()

    const matches = this.#load().filter((candidate) => {
      if (mpn !== undefined && candidate.mpn.toLowerCase() !== mpn) return false
      if (
        query.selectionType !== undefined &&
        !candidate.selectionTypes.some((type) =>
          selectionTypesCompatible(type, query.selectionType!),
        )
      ) {
        return false
      }
      if (text !== undefined && text !== '') {
        const haystack = `${candidate.mpn} ${candidate.manufacturer} ${
          candidate.description ?? ''
        }`.toLowerCase()
        if (!haystack.includes(text)) return false
      }
      return true
    })

    const merged: ComponentCandidate[] = []
    const seen = new Set<string>()
    let contractBomRows = 0
    for (const [index, row] of bom.entries()) {
      const candidate = candidateFromBomRow(row, index)
      if (candidate === undefined) continue
      if (query.selectionType !== undefined && candidate.selectionTypes.length > 0) continue
      if (mpn !== undefined && candidate.mpn.toLowerCase() !== mpn) continue
      if (text !== undefined && text !== '') {
        const haystack = `${candidate.mpn} ${candidate.manufacturer}`.toLowerCase()
        if (!haystack.includes(text)) continue
      }
      contractBomRows += 1
      const key = `${candidate.mpn.toLowerCase()}\u0000${candidate.manufacturer.toLowerCase()}`
      seen.add(key)
      merged.push(candidate)
    }
    for (const candidate of matches) {
      const key = `${candidate.mpn.toLowerCase()}\u0000${candidate.manufacturer.toLowerCase()}`
      if (seen.has(key)) continue
      seen.add(key)
      merged.push(candidate)
    }
    merged.sort((left, right) => {
      const sourceRank = (candidate: ComponentCandidate): number =>
        candidate.source === 'contract-bom' ? 0 : candidate.source === 'lcsc' ? 1 : 2
      return (
        sourceRank(left) - sourceRank(right) ||
        CONFIDENCE_RANK[left.confidence] - CONFIDENCE_RANK[right.confidence] ||
        left.mpn.localeCompare(right.mpn)
      )
    })

    const candidates = merged.slice(0, limit)
    return {
      candidates,
      count: candidates.length,
      contractBomRows,
      libraryVersion: LIBRARY_VERSION,
    }
  }
}
