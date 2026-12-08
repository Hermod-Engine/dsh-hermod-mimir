export type Tier = 'S' | 'A' | 'P' | 'B'
export type Confidence = 'low' | 'medium' | 'high'

export interface DecisionOptionRef {
  id: string
  label: string
}

export interface RecommendationRequest {
  stage: string
  field: string
  evidence?: string
  options: DecisionOptionRef[]
}

export interface RecommendationResult {
  recommendedOptionId: string
  confidence: Confidence
  /** Only curated S/A knowledge may recommend; B traces must be promoted first. */
  tier: 'S' | 'A'
  basis: string[]
  libraryVersion: string
}

export interface TraceRecord {
  id: string
  at: string
  tier: 'B'
  source: string
  symptom: string
  rootCause: string
  countermeasure: string
  evidence: string[]
  refs: Record<string, string>
}

/** Deterministic recommendation target derived from one B trace. */
export interface TraceTarget {
  stage: string
  field: string
  code: string
}

/** A B trace as returned by search, with its derived target when one exists. */
export interface TraceMatch extends TraceRecord {
  target?: TraceTarget
}

export interface TraceQuery {
  /** Case-insensitive substring across symptom, root cause, countermeasure, evidence. */
  text?: string
  limit?: number
  /** Structured filters, all ANDed. stage/field/code use the derived target. */
  stage?: string
  field?: string
  code?: string
  executor?: string
  tool?: string
}

export interface TraceSearchResult {
  tracePaths: string[]
  /** JSONL lines examined (valid or not). */
  scanned: number
  records: TraceMatch[]
  /** B-tier records are observations, not recommendation evidence. */
  promotionRequired: true
}

export type PromotionTier = 'P' | 'A' | 'Rejected'

/** A promoted knowledge entry; only tier A is eligible for recommendation. */
export interface PromotionEntry {
  id: string
  tier: PromotionTier
  key: string
  stage: string
  field: string
  optionId: string
  confidence: Confidence
  basis: string[]
  symptom: string
  rootCause: string
  countermeasure: string
  occurrences: number
  distinctDays: number
  sourceTraceIds: string[]
  firstSeenAt: string
  lastSeenAt: string
  promotedAt: string
  reviewedAt?: string
  reviewedBy?: string
  approvedAt?: string
  approvedBy?: string
}

/** A deterministic B-to-P candidate; not yet persisted. */
export interface PromotionCandidate {
  key: string
  stage: string
  field: string
  optionId: string
  code: string
  confidence: Confidence
  basis: string[]
  symptom: string
  rootCause: string
  countermeasure: string
  occurrences: number
  distinctDays: number
  sourceTraceIds: string[]
  firstSeenAt: string
  lastSeenAt: string
}

export interface SkippedPromotionGroup {
  key: string
  occurrences: number
  distinctDays: number
  reason: string
}

export interface PromotionStats {
  P: number
  A: number
  Rejected: number
}

export interface KnowledgeStats {
  version: string
  entriesByTier: Record<Tier, number>
  tracePaths: string[]
  traceCount: number
  promotions: PromotionStats
  promotionPath: string
}

/** Adoption/deviation totals for one recommendation tier. */
export interface RecommendationTierStats {
  tier: string
  recommended: number
  adopted: number
  deviated: number
  adoptionRate: number
}

/** Adoption/deviation/staleness for one derived recommendation target. */
export interface RecommendationTargetStats {
  stage: string
  field: string
  code: string
  recommended: number
  adopted: number
  deviated: number
  adoptionRate: number
  chosenOptions: string[]
  recommendedOptions: string[]
  /** True when engineers chose more than one option for the same target. */
  divergent: boolean
  firstSeenAt: string
  lastSeenAt: string
  ageDays: number
  stale: boolean
}

/** One engineer deviation from a Mimir recommendation. */
export interface RecommendationDeviation {
  at: string
  stage: string
  field: string
  recommendedOptionId: string
  chosenOptionId: string
  tier: string
}

/**
 * Knowledge-flywheel metrics derived only from decision-resolved B traces that
 * carry both a recommendation and the chosen option. Deterministic; `now` is
 * injectable for tests.
 */
export interface RecommendationStats {
  version: string
  generatedAt: string
  staleDays: number
  tracePaths: string[]
  totals: {
    recommended: number
    adopted: number
    deviated: number
    adoptionRate: number
    deviationRate: number
  }
  byTier: RecommendationTierStats[]
  targets: RecommendationTargetStats[]
  deviations: RecommendationDeviation[]
  deviationCount: number
  staleTargets: number
  divergentTargets: number
}
