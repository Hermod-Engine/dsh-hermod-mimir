import type { Config } from './config.js'
import {
  CandidateStore,
  type CandidateQuery,
  type CandidateSearchResult,
  type ContractBomRow,
} from './candidates.js'
import type {
  KnowledgeStats,
  PromotionEntry,
  PromotionTier,
  RecommendationRequest,
  RecommendationResult,
  RecommendationStats,
  TraceSearchResult,
} from './contracts.js'
import { KnowledgeBase } from './knowledge.js'
import type { PromotionScanResult } from './promotions.js'
import {
  SimulatedSupplier,
  type SupplierQuoteRequest,
  type SupplierQuoteResult,
} from './suppliers.js'

/** Service key Heimdall resolves with `ctx.get('hermodKnowledge')`. */
export const KNOWLEDGE_SERVICE = 'hermodKnowledge'

/**
 * Plain service object registered with `ctx.provide`. It deliberately does
 * not extend Cordis `Service`, so a plugin-local cordis copy cannot introduce
 * a second `Service` identity across the host boundary.
 */
export class MimirService {
  readonly #knowledge: KnowledgeBase
  readonly #candidates: CandidateStore
  readonly #supplier: SimulatedSupplier

  constructor(config: Config) {
    this.#knowledge = new KnowledgeBase(config)
    this.#candidates = new CandidateStore({ path: config.candidatePath })
    this.#supplier = new SimulatedSupplier()
  }

  loadKnowledge(): { version: string; entries: unknown[] } {
    return this.#knowledge.loadKnowledge()
  }

  /** Search the LCSC-first candidate cache and merge locked contract BOM rows. */
  searchCandidates(
    query: CandidateQuery,
    contractBom: readonly ContractBomRow[] = [],
  ): CandidateSearchResult {
    return this.#candidates.search(query, contractBom)
  }

  /**
   * Quote one component through the configured supplier adapter. Live LCSC
   * access is deferred; the simulated adapter is deterministic for tests.
   */
  quoteComponent(request: SupplierQuoteRequest): SupplierQuoteResult {
    return this.#supplier.quote(request)
  }

  recommend(request: RecommendationRequest): RecommendationResult | undefined {
    return this.#knowledge.recommend(request)
  }

  searchTraces(query: { text?: string; limit?: number }): TraceSearchResult {
    return this.#knowledge.searchTraces(query)
  }

  stats(): KnowledgeStats {
    return this.#knowledge.stats()
  }

  /** Adoption/deviation/staleness metrics over decision-resolved traces. */
  recommendationStats(options?: { now?: string; staleDays?: number }): RecommendationStats {
    return this.#knowledge.recommendationStats(options)
  }

  get promotionPath(): string {
    return this.#knowledge.promotionPath
  }

  promotionCandidates(options?: {
    minOccurrences?: number
    minDistinctDays?: number
  }): PromotionScanResult {
    return this.#knowledge.promotionCandidates(options)
  }

  promoteCandidates(options?: {
    minOccurrences?: number
    minDistinctDays?: number
  }): { promoted: PromotionEntry[]; scan: PromotionScanResult; promotionPath: string } {
    return this.#knowledge.promoteCandidates(options)
  }

  listPromotions(tier?: PromotionTier): PromotionEntry[] {
    return this.#knowledge.listPromotions(tier)
  }

  reviewPromotion(
    id: string,
    decision: 'approve' | 'reject',
    reviewer: string,
  ): PromotionEntry {
    return this.#knowledge.reviewPromotion(id, decision, reviewer)
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Present when dsh-hermod-mimir is mounted. */
    hermodKnowledge: MimirService
  }
}
