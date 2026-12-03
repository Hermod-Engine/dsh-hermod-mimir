import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { dirname, resolve } from 'node:path'
import type {
  Confidence,
  PromotionCandidate,
  PromotionEntry,
  PromotionTier,
  SkippedPromotionGroup,
  TraceRecord,
} from './contracts.js'

const FILE_VERSION = 'mimir-promotions@1'

export class MimirPromotionError extends Error {
  readonly code = 'MIMIR_PROMOTION_INVALID'

  constructor(message: string) {
    super(message)
    this.name = 'MimirPromotionError'
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isTier(value: unknown): value is PromotionTier {
  return value === 'P' || value === 'A' || value === 'Rejected'
}

function isConfidence(value: unknown): value is Confidence {
  return value === 'low' || value === 'medium' || value === 'high'
}

function parseEntry(raw: unknown, index: number, path: string): PromotionEntry {
  if (
    !isRecord(raw) ||
    typeof raw.id !== 'string' ||
    !isTier(raw.tier) ||
    typeof raw.key !== 'string' ||
    typeof raw.stage !== 'string' ||
    typeof raw.field !== 'string' ||
    typeof raw.optionId !== 'string' ||
    !isConfidence(raw.confidence) ||
    !Array.isArray(raw.basis) ||
    !raw.basis.every((item) => typeof item === 'string') ||
    typeof raw.symptom !== 'string' ||
    typeof raw.rootCause !== 'string' ||
    typeof raw.countermeasure !== 'string' ||
    typeof raw.occurrences !== 'number' ||
    typeof raw.distinctDays !== 'number' ||
    !Array.isArray(raw.sourceTraceIds) ||
    !raw.sourceTraceIds.every((item) => typeof item === 'string') ||
    typeof raw.firstSeenAt !== 'string' ||
    typeof raw.lastSeenAt !== 'string' ||
    typeof raw.promotedAt !== 'string'
  ) {
    throw new MimirPromotionError(`${path} entry[${index}] is not a valid promotion entry.`)
  }

  const entry: PromotionEntry = {
    id: raw.id,
    tier: raw.tier,
    key: raw.key,
    stage: raw.stage,
    field: raw.field,
    optionId: raw.optionId,
    confidence: raw.confidence,
    basis: raw.basis,
    symptom: raw.symptom,
    rootCause: raw.rootCause,
    countermeasure: raw.countermeasure,
    occurrences: raw.occurrences,
    distinctDays: raw.distinctDays,
    sourceTraceIds: raw.sourceTraceIds,
    firstSeenAt: raw.firstSeenAt,
    lastSeenAt: raw.lastSeenAt,
    promotedAt: raw.promotedAt,
  }
  if (typeof raw.reviewedAt === 'string') entry.reviewedAt = raw.reviewedAt
  if (typeof raw.reviewedBy === 'string') entry.reviewedBy = raw.reviewedBy
  if (typeof raw.approvedAt === 'string') entry.approvedAt = raw.approvedAt
  if (typeof raw.approvedBy === 'string') entry.approvedBy = raw.approvedBy
  return entry
}

/**
 * Append-only-by-review promotion store. Writes are atomic (tmp + rename) so
 * a crash cannot leave a half-written knowledge file.
 */
export class PromotionStore {
  readonly #path: string

  constructor(path: string) {
    this.#path = resolve(path)
  }

  get path(): string {
    return this.#path
  }

  load(): PromotionEntry[] {
    if (!existsSync(this.#path)) return []
    let raw: unknown
    try {
      raw = JSON.parse(readFileSync(this.#path, 'utf8'))
    } catch (error) {
      throw new MimirPromotionError(
        `Promotion file ${this.#path} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
    if (!isRecord(raw) || !Array.isArray(raw.entries)) {
      throw new MimirPromotionError(`${this.#path} must contain {version, entries[]}.`)
    }
    return raw.entries.map((entry, index) => parseEntry(entry, index, this.#path))
  }

  save(entries: readonly PromotionEntry[]): void {
    mkdirSync(dirname(this.#path), { recursive: true })
    const tmp = `${this.#path}.tmp`
    writeFileSync(
      tmp,
      `${JSON.stringify({ version: FILE_VERSION, entries }, null, 2)}\n`,
      'utf8',
    )
    renameSync(tmp, this.#path)
  }

  list(tier?: PromotionTier): PromotionEntry[] {
    const entries = this.load()
    return tier === undefined ? entries : entries.filter((entry) => entry.tier === tier)
  }

  addCandidates(candidates: readonly PromotionCandidate[], now: string): PromotionEntry[] {
    const entries = this.load()
    const keys = new Set(entries.map((entry) => entry.key))
    const promoted: PromotionEntry[] = []

    for (const candidate of candidates) {
      if (keys.has(candidate.key)) continue
      const entry: PromotionEntry = {
        id: `pm_${createHash('sha1').update(candidate.key).digest('hex').slice(0, 12)}`,
        tier: 'P',
        key: candidate.key,
        stage: candidate.stage,
        field: candidate.field,
        optionId: candidate.optionId,
        confidence: candidate.confidence,
        basis: [...candidate.basis],
        symptom: candidate.symptom,
        rootCause: candidate.rootCause,
        countermeasure: candidate.countermeasure,
        occurrences: candidate.occurrences,
        distinctDays: candidate.distinctDays,
        sourceTraceIds: [...candidate.sourceTraceIds],
        firstSeenAt: candidate.firstSeenAt,
        lastSeenAt: candidate.lastSeenAt,
        promotedAt: now,
      }
      entries.push(entry)
      promoted.push(entry)
    }

    if (promoted.length > 0) this.save(entries)
    return promoted
  }

  review(
    id: string,
    decision: 'approve' | 'reject',
    reviewer: string,
    now: string,
  ): PromotionEntry {
    const entries = this.load()
    const entry = entries.find((candidate) => candidate.id === id)
    if (!entry) {
      throw new MimirPromotionError(`Promotion entry ${id} does not exist.`)
    }
    if (entry.tier !== 'P') {
      throw new MimirPromotionError(
        `Promotion entry ${id} is ${entry.tier}; only P entries can be reviewed.`,
      )
    }

    entry.tier = decision === 'approve' ? 'A' : 'Rejected'
    entry.reviewedAt = now
    entry.reviewedBy = reviewer
    if (decision === 'approve') {
      entry.approvedAt = now
      entry.approvedBy = reviewer
    }
    this.save(entries)
    return entry
  }
}

const CODE_TARGETS: Record<string, { stage: string; field: string }> = {
  KICAD_MISSING: { stage: 'electrical', field: 'netlist' },
  KICAD_EXPORT_FAILED: { stage: 'electrical', field: 'netlist' },
  ERC_ERROR: { stage: 'electrical', field: 'netlist' },
  ERC_FAILED: { stage: 'electrical', field: 'netlist' },
  DRC_ERROR: { stage: 'electrical', field: 'netlist' },
  DRC_FAILED: { stage: 'electrical', field: 'netlist' },
  DRC_UNCONNECTED: { stage: 'electrical', field: 'netlist' },
  DRC_SCHEMATIC_PARITY: { stage: 'electrical', field: 'netlist' },
  STRESS_LIMIT_EXCEEDED: { stage: 'mechanical', field: 'enclosure' },
  DEFLECTION_LIMIT_EXCEEDED: { stage: 'mechanical', field: 'enclosure' },
  THERMAL_LIMIT_EXCEEDED: { stage: 'cross_domain', field: 'interfaces' },
  CADQUERY_MISSING: { stage: 'mechanical', field: 'enclosure' },
  MISSING_REF: { stage: 'sourcing', field: 'components' },
  DUPLICATE_REF: { stage: 'sourcing', field: 'components' },
  MISSING_MPN: { stage: 'sourcing', field: 'components' },
  INVALID_QUANTITY: { stage: 'sourcing', field: 'components' },
  OUT_OF_ENCLOSURE: { stage: 'mechanical', field: 'enclosure' },
  ENCLOSURE_OVERLAP: { stage: 'mechanical', field: 'enclosure' },
  COMPONENT_OVERLAP: { stage: 'mechanical', field: 'enclosure' },
  CLEARANCE_VIOLATION: { stage: 'mechanical', field: 'enclosure' },
  INVALID_GEOMETRY: { stage: 'mechanical', field: 'enclosure' },
}

function extractCode(record: TraceRecord): string {
  for (const item of record.evidence) {
    const match = /^([A-Z][A-Z0-9_]{2,}):/.exec(item)
    if (match) return match[1] as string
  }
  const match = /failed:\s*([A-Z][A-Z0-9_]+)/.exec(record.symptom)
  return match?.[1] ?? 'UNKNOWN'
}

/** Deterministic mapping from one B trace to a recommendation target. */
export function deriveTarget(
  record: TraceRecord,
): { code: string; stage: string; field: string } | undefined {
  if (record.refs.executor !== undefined) {
    const code = extractCode(record)
    const target = CODE_TARGETS[code]
    return target === undefined ? undefined : { code, ...target }
  }

  if (record.refs.action !== undefined) {
    const field =
      record.refs.field ??
      record.evidence
        .find((item) => item.startsWith('unresolved:'))
        ?.slice('unresolved:'.length)
    const stage = record.refs.stage
    if (field === undefined || stage === undefined) return undefined
    const action = record.refs.action.toUpperCase().replace(/[^A-Z0-9]+/g, '_')
    return { code: `CANVAS_${action}`, stage, field }
  }

  return undefined
}

export interface PromotionScanOptions {
  minOccurrences: number
  minDistinctDays: number
}

export interface PromotionScanResult {
  candidates: PromotionCandidate[]
  skipped: SkippedPromotionGroup[]
  recordCount: number
}

function dayOf(record: TraceRecord): string {
  return record.at.slice(0, 10)
}

/**
 * Deterministic evidence strength. Thresholds scale with the configured
 * minimums so an operator can raise the bar without changing the code.
 */
function evidenceStrength(
  occurrences: number,
  distinctDays: number,
  options: PromotionScanOptions,
): { confidence: Confidence; rule: string } {
  const strongDays = Math.max(3, options.minDistinctDays)
  if (occurrences >= options.minOccurrences * 3 && distinctDays >= strongDays) {
    return {
      confidence: 'high',
      rule: `high: >=${options.minOccurrences * 3} occurrences across >=${strongDays} days`,
    }
  }
  if (occurrences >= options.minOccurrences * 2 || distinctDays >= strongDays) {
    return {
      confidence: 'medium',
      rule: `medium: >=${options.minOccurrences * 2} occurrences or >=${strongDays} days`,
    }
  }
  return { confidence: 'low', rule: 'low: minimum thresholds only' }
}

/** Group B traces by target + code and return deterministic P candidates. */
export function collectPromotionCandidates(
  records: readonly TraceRecord[],
  existingKeys: ReadonlySet<string>,
  options: PromotionScanOptions,
): PromotionScanResult {
  interface Group {
    code: string
    stage: string
    field: string
    records: TraceRecord[]
  }
  const groups = new Map<string, Group>()
  const untargeted = new Map<string, TraceRecord[]>()

  for (const record of records) {
    const target = deriveTarget(record)
    if (target === undefined) {
      const key = `untargeted:${extractCode(record)}`
      const bucket = untargeted.get(key) ?? []
      bucket.push(record)
      untargeted.set(key, bucket)
      continue
    }
    const key = `${target.stage}.${target.field}:${target.code}`
    const group = groups.get(key) ?? {
      code: target.code,
      stage: target.stage,
      field: target.field,
      records: [],
    }
    group.records.push(record)
    groups.set(key, group)
  }

  const candidates: PromotionCandidate[] = []
  const skipped: SkippedPromotionGroup[] = []

  for (const [key, group] of groups) {
    const sorted = [...group.records].sort((left, right) => left.at.localeCompare(right.at))
    const latest = sorted[sorted.length - 1] as TraceRecord
    const days = new Set(sorted.map(dayOf))
    const occurrences = sorted.length
    const distinctDays = days.size

    if (existingKeys.has(key)) {
      skipped.push({ key, occurrences, distinctDays, reason: 'already recorded' })
      continue
    }
    if (occurrences < options.minOccurrences) {
      skipped.push({
        key,
        occurrences,
        distinctDays,
        reason: `below minOccurrences (${options.minOccurrences})`,
      })
      continue
    }
    if (distinctDays < options.minDistinctDays) {
      skipped.push({
        key,
        occurrences,
        distinctDays,
        reason: `below minDistinctDays (${options.minDistinctDays})`,
      })
      continue
    }

    const strength = evidenceStrength(occurrences, distinctDays, options)
    const sources = new Set(
      sorted.map((record) => record.refs.tool ?? record.refs.executor ?? record.source),
    )

    candidates.push({
      key,
      stage: group.stage,
      field: group.field,
      optionId: 'manual_supply',
      code: group.code,
      confidence: strength.confidence,
      basis: [
        `Promoted from ${occurrences} B-tier trace(s) across ${distinctDays} day(s).`,
        `Code: ${group.code}`,
        `Span: ${sorted[0]?.at ?? latest.at} .. ${latest.at}`,
        `Evidence strength: ${strength.confidence} (${strength.rule}).`,
        `Distinct sources: ${sources.size}.`,
        latest.countermeasure,
      ],
      symptom: latest.symptom,
      rootCause: latest.rootCause,
      countermeasure: latest.countermeasure,
      occurrences,
      distinctDays,
      sourceTraceIds: sorted.map((record) => record.id),
      firstSeenAt: sorted[0]?.at ?? latest.at,
      lastSeenAt: latest.at,
    })
  }

  for (const [key, bucket] of untargeted) {
    const days = new Set(bucket.map(dayOf))
    skipped.push({
      key,
      occurrences: bucket.length,
      distinctDays: days.size,
      reason: 'no deterministic stage/field target',
    })
  }

  return { candidates, skipped, recordCount: records.length }
}
