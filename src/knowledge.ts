import { existsSync, readFileSync } from 'node:fs'
import type { Config } from './config.js'
import type {
  Confidence,
  KnowledgeStats,
  PromotionEntry,
  PromotionTier,
  RecommendationRequest,
  RecommendationResult,
  RecommendationStats,
  Tier,
  TraceMatch,
  TraceQuery,
  TraceRecord,
  TraceSearchResult,
} from './contracts.js'
import { computeRecommendationStats } from './metrics.js'
import {
  collectPromotionCandidates,
  deriveTarget,
  PromotionStore,
  type PromotionScanResult,
} from './promotions.js'

interface KnowledgeEntry {
  id: string
  tier: 'S' | 'A'
  stage: string
  field: string
  optionId: string
  confidence: Confidence
  basis: string[]
}

interface KnowledgeFile {
  version: string
  entries: KnowledgeEntry[]
}

export class MimirKnowledgeError extends Error {
  readonly code = 'MIMIR_KNOWLEDGE_INVALID'

  constructor(message: string) {
    super(message)
    this.name = 'MimirKnowledgeError'
  }
}

const CONFIDENCE_RANK: Record<Confidence, number> = {
  high: 0,
  medium: 1,
  low: 2,
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseKnowledge(raw: unknown, path: string): KnowledgeFile {
  if (!isRecord(raw) || typeof raw.version !== 'string' || !Array.isArray(raw.entries)) {
    throw new MimirKnowledgeError(`${path} must contain {version, entries[]}.`)
  }

  const entries: KnowledgeEntry[] = []
  for (const [index, entry] of raw.entries.entries()) {
    if (
      !isRecord(entry) ||
      typeof entry.id !== 'string' ||
      (entry.tier !== 'S' && entry.tier !== 'A') ||
      typeof entry.stage !== 'string' ||
      typeof entry.field !== 'string' ||
      typeof entry.optionId !== 'string' ||
      (entry.confidence !== 'low' &&
        entry.confidence !== 'medium' &&
        entry.confidence !== 'high') ||
      !Array.isArray(entry.basis) ||
      !entry.basis.every((item) => typeof item === 'string')
    ) {
      throw new MimirKnowledgeError(`${path} entry[${index}] is not a valid S/A entry.`)
    }
    entries.push({
      id: entry.id,
      tier: entry.tier,
      stage: entry.stage,
      field: entry.field,
      optionId: entry.optionId,
      confidence: entry.confidence,
      basis: entry.basis,
    })
  }

  return { version: raw.version, entries }
}

function parseTraceLine(line: string): TraceRecord | undefined {
  let raw: unknown
  try {
    raw = JSON.parse(line)
  } catch {
    return undefined
  }
  if (
    !isRecord(raw) ||
    typeof raw.id !== 'string' ||
    typeof raw.at !== 'string' ||
    raw.tier !== 'B' ||
    typeof raw.source !== 'string' ||
    typeof raw.symptom !== 'string' ||
    typeof raw.rootCause !== 'string' ||
    typeof raw.countermeasure !== 'string' ||
    !Array.isArray(raw.evidence) ||
    !raw.evidence.every((item) => typeof item === 'string') ||
    !isRecord(raw.refs) ||
    !Object.values(raw.refs).every((item) => typeof item === 'string')
  ) {
    return undefined
  }
  return {
    id: raw.id,
    at: raw.at,
    tier: 'B',
    source: raw.source,
    symptom: raw.symptom,
    rootCause: raw.rootCause,
    countermeasure: raw.countermeasure,
    evidence: raw.evidence,
    refs: raw.refs as Record<string, string>,
  }
}

/**
 * Read-only knowledge base plus the B -> P -> A promotion gate.
 *
 * Recommendations come only from curated S/A entries and manually approved
 * promotion entries. P entries are never recommendation evidence.
 */
export class KnowledgeBase {
  readonly #config: Config
  readonly #promotions: PromotionStore

  constructor(config: Config) {
    this.#config = config
    this.#promotions = new PromotionStore(config.promotionPath)
  }

  get promotionPath(): string {
    return this.#promotions.path
  }

  loadKnowledge(): KnowledgeFile {
    const path = this.#config.knowledgePath
    if (!existsSync(path)) {
      throw new MimirKnowledgeError(`Knowledge file not found: ${path}`)
    }
    let raw: unknown
    try {
      raw = JSON.parse(readFileSync(path, 'utf8'))
    } catch (error) {
      throw new MimirKnowledgeError(
        `Knowledge file ${path} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
    return parseKnowledge(raw, path)
  }

  /** Read every valid B-tier trace from the configured JSONL files. */
  readTraces(): { records: TraceRecord[]; scanned: number } {
    const records: TraceRecord[] = []
    let scanned = 0

    for (const path of this.#config.tracePaths) {
      if (!existsSync(path)) continue
      for (const line of readFileSync(path, 'utf8').split('\n')) {
        if (line.trim().length === 0) continue
        scanned += 1
        const record = parseTraceLine(line)
        if (record) records.push(record)
      }
    }

    return { records, scanned }
  }

  recommend(request: RecommendationRequest): RecommendationResult | undefined {
    const knowledge = this.loadKnowledge()
    const approved = this.#promotions.list('A').map((entry) => ({
      id: entry.id,
      tier: 'A' as const,
      stage: entry.stage,
      field: entry.field,
      optionId: entry.optionId,
      confidence: entry.confidence,
      basis: entry.basis,
    }))
    const entries: KnowledgeEntry[] = [...knowledge.entries, ...approved]
    const optionIds = new Set(request.options.map((option) => option.id))

    const candidates = entries
      .filter(
        (entry) =>
          entry.field === request.field &&
          (entry.stage === request.stage || entry.stage === '*') &&
          optionIds.has(entry.optionId),
      )
      .sort((left, right) => {
        if (left.tier !== right.tier) return left.tier === 'S' ? -1 : 1
        const confidence = CONFIDENCE_RANK[left.confidence] - CONFIDENCE_RANK[right.confidence]
        return confidence !== 0 ? confidence : left.id.localeCompare(right.id)
      })

    const best = candidates[0]
    if (!best) return undefined

    return {
      recommendedOptionId: best.optionId,
      confidence: best.confidence,
      tier: best.tier,
      basis: [...best.basis],
      libraryVersion: `${knowledge.version}+A-promotions:${approved.length}`,
    }
  }

  searchTraces(query: TraceQuery): TraceSearchResult {
    const needle = query.text?.trim().toLowerCase()
    const limit = Math.max(
      1,
      Math.min(Math.floor(query.limit ?? 20), this.#config.maxTraceRecords),
    )
    const { records, scanned } = this.readTraces()
    const filtered: TraceMatch[] = []

    for (const record of records) {
      const target = deriveTarget(record)
      if (query.stage !== undefined && target?.stage !== query.stage) continue
      if (query.field !== undefined && target?.field !== query.field) continue
      if (query.code !== undefined && target?.code !== query.code) continue
      if (query.executor !== undefined && record.refs.executor !== query.executor) continue
      if (query.tool !== undefined && record.refs.tool !== query.tool) continue

      if (needle !== undefined) {
        const haystack = [
          record.symptom,
          record.rootCause,
          record.countermeasure,
          ...record.evidence,
        ]
          .join('\n')
          .toLowerCase()
        if (!haystack.includes(needle)) continue
      }

      filtered.push(target === undefined ? record : { ...record, target })
    }

    filtered.sort((left, right) => right.at.localeCompare(left.at))
    return {
      tracePaths: [...this.#config.tracePaths],
      scanned,
      records: filtered.slice(0, limit),
      promotionRequired: true,
    }
  }

  promotionCandidates(options?: {
    minOccurrences?: number
    minDistinctDays?: number
  }): PromotionScanResult {
    const { records } = this.readTraces()
    const existingKeys = new Set(this.#promotions.list().map((entry) => entry.key))
    return collectPromotionCandidates(records, existingKeys, {
      minOccurrences: Math.max(
        1,
        Math.floor(options?.minOccurrences ?? this.#config.minOccurrences),
      ),
      minDistinctDays: Math.max(
        1,
        Math.floor(options?.minDistinctDays ?? this.#config.minDistinctDays),
      ),
    })
  }

  promoteCandidates(options?: {
    minOccurrences?: number
    minDistinctDays?: number
  }): { promoted: PromotionEntry[]; scan: PromotionScanResult; promotionPath: string } {
    const scan = this.promotionCandidates(options)
    const promoted = this.#promotions.addCandidates(
      scan.candidates,
      new Date().toISOString(),
    )
    return { promoted, scan, promotionPath: this.#promotions.path }
  }

  listPromotions(tier?: PromotionTier): PromotionEntry[] {
    return this.#promotions.list(tier)
  }

  reviewPromotion(
    id: string,
    decision: 'approve' | 'reject',
    reviewer: string,
  ): PromotionEntry {
    return this.#promotions.review(id, decision, reviewer, new Date().toISOString())
  }

  stats(): KnowledgeStats {
    const knowledge = this.loadKnowledge()
    const entriesByTier: Record<Tier, number> = { S: 0, A: 0, P: 0, B: 0 }
    for (const entry of knowledge.entries) entriesByTier[entry.tier] += 1

    const { records } = this.readTraces()
    const promoted = this.#promotions.list()
    const promotions = {
      P: promoted.filter((entry) => entry.tier === 'P').length,
      A: promoted.filter((entry) => entry.tier === 'A').length,
      Rejected: promoted.filter((entry) => entry.tier === 'Rejected').length,
    }

    return {
      version: knowledge.version,
      entriesByTier,
      tracePaths: [...this.#config.tracePaths],
      traceCount: records.length,
      promotions,
      promotionPath: this.#promotions.path,
    }
  }

  /**
   * Adoption/deviation/staleness of Mimir recommendations, computed from
   * decision-resolved traces that recorded both the recommendation and the
   * option the engineer chose. Pure over the trace files; `now` is injectable.
   */
  recommendationStats(options: { now?: string; staleDays?: number } = {}): RecommendationStats {
    const { records } = this.readTraces()
    return computeRecommendationStats(records, {
      tracePaths: this.#config.tracePaths,
      ...(options.now === undefined ? {} : { now: options.now }),
      ...(options.staleDays === undefined ? {} : { staleDays: options.staleDays }),
    })
  }
}
