import {
  defineTool,
  type ToolDefinition,
  type ValueSchemaSpec,
} from '@deepseek-ai/dsh-tools'
import type {
  KnowledgeStats,
  PromotionEntry,
  PromotionTier,
  RecommendationRequest,
  RecommendationResult,
  RecommendationStats,
  TraceQuery,
  TraceSearchResult,
} from './contracts.js'
import type { PromotionScanResult } from './promotions.js'

const DESIGN_STAGES = [
  'proposal',
  'sourcing',
  'electrical',
  'mechanical',
  'cross_domain',
  'debug',
] as const

export interface MimirToolDeps {
  knowledge: {
    readonly promotionPath: string
    loadKnowledge(): { version: string; entries: unknown[] }
    recommend(request: RecommendationRequest): RecommendationResult | undefined
    searchTraces(query: TraceQuery): TraceSearchResult
    stats(): KnowledgeStats
    recommendationStats(options?: { now?: string; staleDays?: number }): RecommendationStats
    promotionCandidates(options?: {
      minOccurrences?: number
      minDistinctDays?: number
    }): PromotionScanResult
    promoteCandidates(options?: {
      minOccurrences?: number
      minDistinctDays?: number
    }): { promoted: PromotionEntry[]; scan: PromotionScanResult; promotionPath: string }
    listPromotions(tier?: PromotionTier): PromotionEntry[]
    reviewPromotion(
      id: string,
      decision: 'approve' | 'reject',
      reviewer: string,
    ): PromotionEntry
  }
}

const RECOMMENDATION_OUTPUT = {
  type: 'object',
  additionalProperties: false,
  properties: {
    found: { type: 'boolean', required: true },
    libraryVersion: { type: 'string', required: true },
    reason: { type: 'string' },
    recommendation: {
      type: 'object',
      additionalProperties: false,
      properties: {
        optionId: { type: 'string', required: true },
        confidence: { type: 'string', required: true, enum: ['low', 'medium', 'high'] },
        tier: { type: 'string', required: true, enum: ['S', 'A'] },
        basis: { type: 'array', required: true, items: { type: 'string' } },
        libraryVersion: { type: 'string', required: true },
      },
    },
  },
} as const satisfies ValueSchemaSpec

const TRACE_RECORD_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string', required: true },
    at: { type: 'string', required: true },
    tier: { type: 'string', required: true, const: 'B' },
    source: { type: 'string', required: true },
    symptom: { type: 'string', required: true },
    rootCause: { type: 'string', required: true },
    countermeasure: { type: 'string', required: true },
    evidence: { type: 'array', required: true, items: { type: 'string' } },
    refs: { type: 'object', required: true, additionalProperties: true },
    target: {
      type: 'object',
      additionalProperties: false,
      properties: {
        stage: { type: 'string', required: true },
        field: { type: 'string', required: true },
        code: { type: 'string', required: true },
      },
    },
  },
} as const satisfies ValueSchemaSpec

const TRACE_SEARCH_OUTPUT = {
  type: 'object',
  additionalProperties: false,
  properties: {
    count: { type: 'number', required: true },
    scanned: { type: 'number', required: true },
    promotionRequired: { type: 'boolean', required: true },
    tracePaths: { type: 'array', required: true, items: { type: 'string' } },
    records: { type: 'array', required: true, items: TRACE_RECORD_SCHEMA },
  },
} as const satisfies ValueSchemaSpec

const STATS_OUTPUT = {
  type: 'object',
  additionalProperties: false,
  properties: {
    version: { type: 'string', required: true },
    entriesByTier: {
      type: 'object',
      required: true,
      additionalProperties: false,
      properties: {
        S: { type: 'number', required: true },
        A: { type: 'number', required: true },
        P: { type: 'number', required: true },
        B: { type: 'number', required: true },
      },
    },
    tracePaths: { type: 'array', required: true, items: { type: 'string' } },
    traceCount: { type: 'number', required: true },
    promotionPath: { type: 'string', required: true },
    promotions: {
      type: 'object',
      required: true,
      additionalProperties: false,
      properties: {
        P: { type: 'number', required: true },
        A: { type: 'number', required: true },
        Rejected: { type: 'number', required: true },
      },
    },
  },
} as const satisfies ValueSchemaSpec

export function createRecommendDecisionTool(deps: MimirToolDeps): ToolDefinition {
  return defineTool({
    name: 'mimir_recommend_decision',
    description:
      'Recommend one CCS decision option from curated S/A knowledge. B-tier traces are never used here; unknown fields return found=false.',
    parameters: {
      stage: { type: 'string', required: true, enum: DESIGN_STAGES },
      field: { type: 'string', required: true, description: 'Contract field path.' },
      evidence: { type: 'string', description: 'Decision node evidence, for context.' },
      options: {
        type: 'array',
        required: true,
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            id: { type: 'string', required: true },
            label: { type: 'string', required: true },
          },
        },
      },
    },
    output: {
      schema: RECOMMENDATION_OUTPUT,
      render(_args, value) {
        if (!value.found || !value.recommendation) {
          return [
            {
              type: 'text',
              text: `Mimir: no S/A recommendation. ${value.reason ?? ''}`.trim(),
            },
          ]
        }
        return [
          {
            type: 'text',
            text: `Mimir recommends ${value.recommendation.optionId} (tier ${value.recommendation.tier}, ${value.recommendation.confidence}); basis: ${value.recommendation.basis.join(' ')}`,
          },
        ]
      },
    },
    async execute(args) {
      try {
        const recommendation = deps.knowledge.recommend({
          stage: args.stage,
          field: args.field,
          ...(args.evidence === undefined ? {} : { evidence: args.evidence }),
          options: args.options.map((option) => ({ id: option.id, label: option.label })),
        })
        if (!recommendation) {
          return {
            found: false,
            libraryVersion: deps.knowledge.loadKnowledge().version,
            reason: `No S/A knowledge matches ${args.stage}.${args.field} and the offered options.`,
          }
        }
        return {
          found: true,
          libraryVersion: recommendation.libraryVersion,
          recommendation: {
            optionId: recommendation.recommendedOptionId,
            confidence: recommendation.confidence,
            tier: recommendation.tier,
            basis: recommendation.basis,
            libraryVersion: recommendation.libraryVersion,
          },
        }
      } catch (error) {
        return {
          found: false,
          libraryVersion: 'unknown',
          reason: error instanceof Error ? error.message : String(error),
        }
      }
    },
  })
}

export function createSearchTracesTool(deps: MimirToolDeps): ToolDefinition {
  return defineTool({
    name: 'mimir_search_traces',
    description:
      'Search Kvasir B-tier reflux traces read-only by text and/or structured stage, field, code, executor, and tool filters. Results are observations only and are marked promotionRequired=true.',
    parameters: {
      text: { type: 'string', description: 'Case-insensitive substring filter.' },
      limit: { type: 'integer', description: 'Maximum records; default 20.' },
      stage: {
        type: 'string',
        description: 'Only traces whose derived promotion target stage matches.',
      },
      field: {
        type: 'string',
        description: 'Only traces whose derived promotion target field matches.',
      },
      code: {
        type: 'string',
        description: 'Only traces whose derived error/countermeasure code matches.',
      },
      executor: {
        type: 'string',
        description: 'Only traces emitted by this executor (e.g. thor, magni).',
      },
      tool: {
        type: 'string',
        description: 'Only traces emitted by this tool (e.g. thor_export_step).',
      },
    },
    output: {
      schema: TRACE_SEARCH_OUTPUT,
      render(_args, value) {
        return [
          {
            type: 'text',
            text: `Mimir traces: ${value.count} B-tier record(s) from ${value.scanned} line(s); promotion required before recommendation.`,
          },
        ]
      },
    },
    async execute(args) {
      const result = deps.knowledge.searchTraces({
        ...(args.text === undefined ? {} : { text: args.text }),
        ...(args.limit === undefined ? {} : { limit: args.limit }),
        ...(args.stage === undefined ? {} : { stage: args.stage }),
        ...(args.field === undefined ? {} : { field: args.field }),
        ...(args.code === undefined ? {} : { code: args.code }),
        ...(args.executor === undefined ? {} : { executor: args.executor }),
        ...(args.tool === undefined ? {} : { tool: args.tool }),
      })
      return {
        count: result.records.length,
        scanned: result.scanned,
        promotionRequired: result.promotionRequired,
        tracePaths: result.tracePaths,
        records: result.records,
      }
    },
  })
}

export function createKnowledgeStatsTool(deps: MimirToolDeps): ToolDefinition {
  return defineTool({
    name: 'mimir_knowledge_stats',
    description:
      'Report curated knowledge counts by tier and the number of readable Kvasir B-tier traces.',
    parameters: {},
    output: {
      schema: STATS_OUTPUT,
      render(_args, value) {
        return [
          {
            type: 'text',
            text: `Mimir ${value.version}: S=${value.entriesByTier.S}, A=${value.entriesByTier.A}, P=${value.entriesByTier.P}, B=${value.entriesByTier.B}; traces=${value.traceCount}.`,
          },
        ]
      },
    },
    async execute() {
      return deps.knowledge.stats()
    },
  })
}

const RECOMMENDATION_TARGET_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    stage: { type: 'string', required: true },
    field: { type: 'string', required: true },
    code: { type: 'string', required: true },
    recommended: { type: 'number', required: true },
    adopted: { type: 'number', required: true },
    deviated: { type: 'number', required: true },
    adoptionRate: { type: 'number', required: true },
    chosenOptions: { type: 'array', required: true, items: { type: 'string' } },
    recommendedOptions: { type: 'array', required: true, items: { type: 'string' } },
    divergent: { type: 'boolean', required: true },
    firstSeenAt: { type: 'string', required: true },
    lastSeenAt: { type: 'string', required: true },
    ageDays: { type: 'number', required: true },
    stale: { type: 'boolean', required: true },
  },
} as const satisfies ValueSchemaSpec

const RECOMMENDATION_STATS_OUTPUT = {
  type: 'object',
  additionalProperties: false,
  properties: {
    version: { type: 'string', required: true },
    generatedAt: { type: 'string', required: true },
    staleDays: { type: 'number', required: true },
    tracePaths: { type: 'array', required: true, items: { type: 'string' } },
    totals: {
      type: 'object',
      required: true,
      additionalProperties: false,
      properties: {
        recommended: { type: 'number', required: true },
        adopted: { type: 'number', required: true },
        deviated: { type: 'number', required: true },
        adoptionRate: { type: 'number', required: true },
        deviationRate: { type: 'number', required: true },
      },
    },
    byTier: {
      type: 'array',
      required: true,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          tier: { type: 'string', required: true },
          recommended: { type: 'number', required: true },
          adopted: { type: 'number', required: true },
          deviated: { type: 'number', required: true },
          adoptionRate: { type: 'number', required: true },
        },
      },
    },
    targets: { type: 'array', required: true, items: RECOMMENDATION_TARGET_SCHEMA },
    deviations: {
      type: 'array',
      required: true,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          at: { type: 'string', required: true },
          stage: { type: 'string', required: true },
          field: { type: 'string', required: true },
          recommendedOptionId: { type: 'string', required: true },
          chosenOptionId: { type: 'string', required: true },
          tier: { type: 'string', required: true },
        },
      },
    },
    deviationCount: { type: 'number', required: true },
    staleTargets: { type: 'number', required: true },
    divergentTargets: { type: 'number', required: true },
  },
} as const satisfies ValueSchemaSpec

export function createRecommendationStatsTool(deps: MimirToolDeps): ToolDefinition {
  return defineTool({
    name: 'mimir_recommendation_stats',
    description:
      'Report knowledge-flywheel health: adoption and deviation of Mimir recommendations, per-target staleness, and divergent choices. Computed only from decision-resolved B traces that recorded both the recommendation and the chosen option; read-only.',
    parameters: {
      staleDays: {
        type: 'integer',
        description: 'Age in days after which a target is reported stale; default 30.',
      },
    },
    output: {
      schema: RECOMMENDATION_STATS_OUTPUT,
      render(_args, value) {
        if (value.totals.recommended === 0) {
          return [
            {
              type: 'text',
              text: 'Mimir flywheel: no decision-resolved traces with both a recommendation and a chosen option yet.',
            },
          ]
        }
        return [
          {
            type: 'text',
            text: `Mimir flywheel: ${value.totals.adopted}/${value.totals.recommended} recommendations adopted (${value.totals.adoptionRate}); ${value.totals.deviated} deviation(s), ${value.staleTargets} stale target(s), ${value.divergentTargets} divergent target(s).`,
          },
        ]
      },
    },
    async execute(args) {
      return deps.knowledge.recommendationStats({
        ...(args.staleDays === undefined ? {} : { staleDays: args.staleDays }),
      })
    },
  })
}

const PROMOTION_ENTRY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string', required: true },
    tier: { type: 'string', required: true, enum: ['P', 'A', 'Rejected'] },
    key: { type: 'string', required: true },
    stage: { type: 'string', required: true },
    field: { type: 'string', required: true },
    optionId: { type: 'string', required: true },
    confidence: { type: 'string', required: true, enum: ['low', 'medium', 'high'] },
    basis: { type: 'array', required: true, items: { type: 'string' } },
    symptom: { type: 'string', required: true },
    rootCause: { type: 'string', required: true },
    countermeasure: { type: 'string', required: true },
    occurrences: { type: 'number', required: true },
    distinctDays: { type: 'number', required: true },
    sourceTraceIds: { type: 'array', required: true, items: { type: 'string' } },
    firstSeenAt: { type: 'string', required: true },
    lastSeenAt: { type: 'string', required: true },
    promotedAt: { type: 'string', required: true },
    reviewedAt: { type: 'string' },
    reviewedBy: { type: 'string' },
    approvedAt: { type: 'string' },
    approvedBy: { type: 'string' },
  },
} as const satisfies ValueSchemaSpec

const PROMOTION_CANDIDATE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    key: { type: 'string', required: true },
    stage: { type: 'string', required: true },
    field: { type: 'string', required: true },
    optionId: { type: 'string', required: true },
    code: { type: 'string', required: true },
    confidence: { type: 'string', required: true, enum: ['low', 'medium', 'high'] },
    basis: { type: 'array', required: true, items: { type: 'string' } },
    symptom: { type: 'string', required: true },
    rootCause: { type: 'string', required: true },
    countermeasure: { type: 'string', required: true },
    occurrences: { type: 'number', required: true },
    distinctDays: { type: 'number', required: true },
    sourceTraceIds: { type: 'array', required: true, items: { type: 'string' } },
    firstSeenAt: { type: 'string', required: true },
    lastSeenAt: { type: 'string', required: true },
  },
} as const satisfies ValueSchemaSpec

const SKIPPED_GROUP_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    key: { type: 'string', required: true },
    occurrences: { type: 'number', required: true },
    distinctDays: { type: 'number', required: true },
    reason: { type: 'string', required: true },
  },
} as const satisfies ValueSchemaSpec

const PROMOTION_PARAMS = {
  minOccurrences: {
    type: 'integer',
    description: 'Override the configured minimum B-tier occurrences.',
  },
  minDistinctDays: {
    type: 'integer',
    description: 'Override the configured minimum distinct days.',
  },
} as const

export function createPromotionCandidatesTool(deps: MimirToolDeps): ToolDefinition {
  return defineTool({
    name: 'mimir_promotion_candidates',
    description:
      'Scan B-tier traces and return deterministic B-to-P promotion candidates. No writes; P entries still cannot recommend.',
    parameters: PROMOTION_PARAMS,
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          promotionPath: { type: 'string', required: true },
          recordCount: { type: 'number', required: true },
          candidates: { type: 'array', required: true, items: PROMOTION_CANDIDATE_SCHEMA },
          skipped: { type: 'array', required: true, items: SKIPPED_GROUP_SCHEMA },
        },
      },
      render(_args, value) {
        return [
          {
            type: 'text',
            text: `Mimir promotion scan: ${value.candidates.length} candidate(s), ${value.skipped.length} skipped group(s), ${value.recordCount} B-tier record(s).`,
          },
        ]
      },
    },
    async execute(args) {
      const scan = deps.knowledge.promotionCandidates({
        ...(args.minOccurrences === undefined ? {} : { minOccurrences: args.minOccurrences }),
        ...(args.minDistinctDays === undefined ? {} : { minDistinctDays: args.minDistinctDays }),
      })
      return {
        promotionPath: deps.knowledge.promotionPath,
        recordCount: scan.recordCount,
        candidates: scan.candidates,
        skipped: scan.skipped,
      }
    },
  })
}

export function createPromoteCandidatesTool(deps: MimirToolDeps): ToolDefinition {
  return defineTool({
    name: 'mimir_promote_candidates',
    description:
      'Promote all deterministic B-to-P candidates into the promotion store. Promoted entries are tier P and never recommend until a human approves them to A.',
    parameters: PROMOTION_PARAMS,
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          promotionPath: { type: 'string', required: true },
          recordCount: { type: 'number', required: true },
          candidateCount: { type: 'number', required: true },
          skippedCount: { type: 'number', required: true },
          promoted: { type: 'array', required: true, items: PROMOTION_ENTRY_SCHEMA },
        },
      },
      render(_args, value) {
        return [
          {
            type: 'text',
            text: `Mimir promoted ${value.promoted.length} B-tier group(s) to P; ${value.skippedCount} group(s) skipped.`,
          },
        ]
      },
    },
    async execute(args) {
      const result = deps.knowledge.promoteCandidates({
        ...(args.minOccurrences === undefined ? {} : { minOccurrences: args.minOccurrences }),
        ...(args.minDistinctDays === undefined ? {} : { minDistinctDays: args.minDistinctDays }),
      })
      return {
        promotionPath: result.promotionPath,
        recordCount: result.scan.recordCount,
        candidateCount: result.scan.candidates.length,
        skippedCount: result.scan.skipped.length,
        promoted: result.promoted,
      }
    },
  })
}

export function createListPromotionsTool(deps: MimirToolDeps): ToolDefinition {
  return defineTool({
    name: 'mimir_list_promotions',
    description:
      'List promoted knowledge entries by tier (P pending review, A approved and recommendable, Rejected).',
    parameters: {
      tier: {
        type: 'string',
        enum: ['P', 'A', 'Rejected'],
        description: 'Optional tier filter.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          promotionPath: { type: 'string', required: true },
          count: { type: 'number', required: true },
          entries: { type: 'array', required: true, items: PROMOTION_ENTRY_SCHEMA },
        },
      },
      render(_args, value) {
        return [
          {
            type: 'text',
            text: `Mimir promotions: ${value.count} entry(ies) at ${value.promotionPath}.`,
          },
        ]
      },
    },
    async execute(args) {
      const entries = deps.knowledge.listPromotions(args.tier)
      return {
        promotionPath: deps.knowledge.promotionPath,
        count: entries.length,
        entries,
      }
    },
  })
}

export function createReviewPromotionTool(deps: MimirToolDeps): ToolDefinition {
  return defineTool({
    name: 'mimir_review_promotion',
    description:
      'Human review of a P promotion: approve moves it to A (recommendable), reject marks it Rejected (never recommendable).',
    parameters: {
      id: { type: 'string', required: true, description: 'Promotion entry id.' },
      decision: {
        type: 'string',
        required: true,
        enum: ['approve', 'reject'],
      },
      reviewer: {
        type: 'string',
        description: 'Reviewer identity; defaults to "human".',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          passed: { type: 'boolean', required: true },
          reason: { type: 'string' },
          entry: PROMOTION_ENTRY_SCHEMA,
        },
      },
      render(_args, value) {
        if (!value.passed || !value.entry) {
          return [
            { type: 'text', text: `Mimir review failed: ${value.reason ?? 'unknown error'}.` },
          ]
        }
        return [
          {
            type: 'text',
            text: `Mimir review: ${value.entry.id} is now ${value.entry.tier} (${value.entry.stage}.${value.entry.field}).`,
          },
        ]
      },
    },
    async execute(args) {
      try {
        const entry = deps.knowledge.reviewPromotion(
          args.id,
          args.decision,
          args.reviewer ?? 'human',
        )
        return { passed: true, entry }
      } catch (error) {
        return {
          passed: false,
          reason: error instanceof Error ? error.message : String(error),
        }
      }
    },
  })
}
