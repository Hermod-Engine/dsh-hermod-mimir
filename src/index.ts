/**
 * Hermod Mimir: knowledge retrieval, S/A recommendation, and the B -> P -> A
 * promotion gate.
 *
 * Recommendations come only from curated S/A entries and human-approved
 * promotion entries. P entries are persisted but never recommendable.
 */

import type { Context } from '@deepseek-ai/cordis'
import { Config } from './config.js'
import { MimirService, KNOWLEDGE_SERVICE } from './service.js'
import {
  createKnowledgeStatsTool,
  createListPromotionsTool,
  createPromotionCandidatesTool,
  createPromoteCandidatesTool,
  createRecommendationStatsTool,
  createRecommendDecisionTool,
  createReviewPromotionTool,
  createSearchTracesTool,
} from './tools.js'

export const name = 'hermod-mimir'
export const inject = ['tools']

export { Config }
export { KNOWLEDGE_SERVICE, MimirService } from './service.js'
export { KnowledgeBase, MimirKnowledgeError } from './knowledge.js'
export { MimirPromotionError, PromotionStore } from './promotions.js'
export {
  CandidateStore,
  MimirCandidateError,
  candidateFromBomRow,
  isComponentCandidate,
  selectionTypesCompatible,
} from './candidates.js'
export type {
  CandidateEvidence,
  CandidatePort,
  CandidateQuery,
  CandidateSearchResult,
  CandidateSource,
  ComponentCandidate,
  ContractBomRow,
  SupplierOffer,
} from './candidates.js'
export type { PromotionScanOptions, PromotionScanResult } from './promotions.js'
export {
  MimirSupplierError,
  SIMULATED_QUOTE_SCENARIOS,
  SIMULATED_QUOTES_LIBRARY_VERSION,
  SIMULATED_SUPPLIER,
  SimulatedSupplier,
  isSimulatedQuoteScenario,
} from './suppliers.js'
export type {
  SimulatedQuoteScenario,
  SimulatedSupplierOptions,
  SupplierQuoteRequest,
  SupplierQuoteResult,
} from './suppliers.js'
export type {
  Confidence,
  DecisionOptionRef,
  KnowledgeStats,
  PromotionCandidate,
  PromotionEntry,
  PromotionStats,
  PromotionTier,
  RecommendationRequest,
  RecommendationResult,
  RecommendationStats,
  SkippedPromotionGroup,
  Tier,
  TraceMatch,
  TraceQuery,
  TraceRecord,
  TraceSearchResult,
  TraceTarget,
} from './contracts.js'
export {
  DEFAULT_STALE_DAYS,
  RECOMMENDATION_STATS_VERSION,
  computeRecommendationStats,
} from './metrics.js'
export type { ComputeRecommendationStatsOptions } from './metrics.js'
export {
  createKnowledgeStatsTool,
  createListPromotionsTool,
  createPromotionCandidatesTool,
  createPromoteCandidatesTool,
  createRecommendationStatsTool,
  createRecommendDecisionTool,
  createReviewPromotionTool,
  createSearchTracesTool,
} from './tools.js'
export type { MimirToolDeps } from './tools.js'

export function apply(ctx: Context, config: Config): void {
  const service = new MimirService(config)
  ctx.provide(KNOWLEDGE_SERVICE, service)
  const deps = { knowledge: service }

  ctx.tools.register(createRecommendDecisionTool(deps))
  ctx.tools.register(createSearchTracesTool(deps))
  ctx.tools.register(createKnowledgeStatsTool(deps))
  ctx.tools.register(createRecommendationStatsTool(deps))
  ctx.tools.register(createPromotionCandidatesTool(deps))
  ctx.tools.register(createPromoteCandidatesTool(deps))
  ctx.tools.register(createListPromotionsTool(deps))
  ctx.tools.register(createReviewPromotionTool(deps))

  ctx.logger(name).info(
    'registered 8 Mimir tools on service %s (knowledge=%s, candidates=%s, traces=%s, promotions=%s)',
    KNOWLEDGE_SERVICE,
    config.knowledgePath,
    config.candidatePath,
    config.tracePaths.join(','),
    config.promotionPath,
  )
}
