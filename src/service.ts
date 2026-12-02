import type { Config } from './config.js'
import type {
  KnowledgeStats,
  PromotionEntry,
  PromotionTier,
  RecommendationRequest,
  RecommendationResult,
  TraceSearchResult,
} from './contracts.js'
import { KnowledgeBase } from './knowledge.js'
import type { PromotionScanResult } from './promotions.js'

/** Service key Heimdall resolves with `ctx.get('hermodKnowledge')`. */
export const KNOWLEDGE_SERVICE = 'hermodKnowledge'

/**
 * Plain service object registered with `ctx.provide`. It deliberately does
 * not extend Cordis `Service`, so a plugin-local cordis copy cannot introduce
 * a second `Service` identity across the host boundary.
 */
export class MimirService {
  readonly #knowledge: KnowledgeBase

  constructor(config: Config) {
    this.#knowledge = new KnowledgeBase(config)
  }

  loadKnowledge(): { version: string; entries: unknown[] } {
    return this.#knowledge.loadKnowledge()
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
