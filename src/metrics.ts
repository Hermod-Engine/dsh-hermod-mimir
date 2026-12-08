/**
 * Knowledge-flywheel metrics over Kvasir B traces.
 *
 * Adoption is only measurable when Kvasir recorded both the recommended option
 * and the option the engineer actually chose; decision-resolved records carry
 * `recommendedOptionId`/`recommendationTier` for exactly that purpose. The
 * computation is pure and deterministic: the caller injects `now` in tests.
 */

import type {
  RecommendationDeviation,
  RecommendationStats,
  RecommendationTargetStats,
  RecommendationTierStats,
  TraceRecord,
} from './contracts.js'
import { deriveTarget } from './promotions.js'

export const RECOMMENDATION_STATS_VERSION = 'hermod-recommendation-stats@0.1.0'
export const DEFAULT_STALE_DAYS = 30
const DAY_MS = 24 * 60 * 60 * 1000
const MAX_DEVIATIONS = 50

export interface ComputeRecommendationStatsOptions {
  tracePaths?: readonly string[]
  /** ISO timestamp used for staleness; injected for deterministic tests. */
  now?: string
  staleDays?: number
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000
}

function rate(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : round4(numerator / denominator)
}

function ageDays(lastSeenAt: string, now: string): number {
  const elapsed = Date.parse(now) - Date.parse(lastSeenAt)
  if (!Number.isFinite(elapsed) || elapsed <= 0) return 0
  return Math.round((elapsed / DAY_MS) * 10) / 10
}

interface TargetGroup {
  stage: string
  field: string
  code: string
  recommended: number
  adopted: number
  deviated: number
  chosenOptions: Set<string>
  recommendedOptions: Set<string>
  firstSeenAt: string
  lastSeenAt: string
}

/** Compute adoption, deviation and staleness from B-tier traces. */
export function computeRecommendationStats(
  records: readonly TraceRecord[],
  options: ComputeRecommendationStatsOptions = {},
): RecommendationStats {
  const now = options.now ?? new Date().toISOString()
  const staleDays = options.staleDays ?? DEFAULT_STALE_DAYS
  const groups = new Map<string, TargetGroup>()
  const deviations: RecommendationDeviation[] = []
  let recommended = 0
  let adopted = 0
  let deviated = 0
  const tierCounts = new Map<
    string,
    { recommended: number; adopted: number; deviated: number }
  >()

  for (const record of records) {
    if (record.refs.action !== 'decision-resolved') continue
    const recommendedOptionId = record.refs.recommendedOptionId
    const chosenOptionId = record.refs.optionId
    if (recommendedOptionId === undefined || chosenOptionId === undefined) continue
    const target = deriveTarget(record)
    if (target === undefined) continue

    const tier = record.refs.recommendationTier ?? 'unknown'
    const isAdopted = chosenOptionId === recommendedOptionId
    recommended += 1
    if (isAdopted) adopted += 1
    else deviated += 1

    const tierCount = tierCounts.get(tier) ?? {
      recommended: 0,
      adopted: 0,
      deviated: 0,
    }
    tierCount.recommended += 1
    if (isAdopted) tierCount.adopted += 1
    else tierCount.deviated += 1
    tierCounts.set(tier, tierCount)

    const key = `${target.stage}\u0000${target.field}\u0000${target.code}`
    const group = groups.get(key) ?? {
      stage: target.stage,
      field: target.field,
      code: target.code,
      recommended: 0,
      adopted: 0,
      deviated: 0,
      chosenOptions: new Set<string>(),
      recommendedOptions: new Set<string>(),
      firstSeenAt: record.at,
      lastSeenAt: record.at,
    }
    group.recommended += 1
    if (isAdopted) group.adopted += 1
    else group.deviated += 1
    group.chosenOptions.add(chosenOptionId)
    group.recommendedOptions.add(recommendedOptionId)
    if (record.at < group.firstSeenAt) group.firstSeenAt = record.at
    if (record.at > group.lastSeenAt) group.lastSeenAt = record.at
    groups.set(key, group)

    if (!isAdopted) {
      deviations.push({
        at: record.at,
        stage: target.stage,
        field: target.field,
        recommendedOptionId,
        chosenOptionId,
        tier,
      })
    }
  }

  const targets: RecommendationTargetStats[] = [...groups.values()]
    .map((group) => {
      const age = ageDays(group.lastSeenAt, now)
      return {
        stage: group.stage,
        field: group.field,
        code: group.code,
        recommended: group.recommended,
        adopted: group.adopted,
        deviated: group.deviated,
        adoptionRate: rate(group.adopted, group.recommended),
        chosenOptions: [...group.chosenOptions].sort(),
        recommendedOptions: [...group.recommendedOptions].sort(),
        divergent: group.chosenOptions.size > 1,
        firstSeenAt: group.firstSeenAt,
        lastSeenAt: group.lastSeenAt,
        ageDays: age,
        stale: age >= staleDays,
      }
    })
    .sort(
      (left, right) =>
        left.stage.localeCompare(right.stage) ||
        left.field.localeCompare(right.field) ||
        left.code.localeCompare(right.code),
    )

  const byTier: RecommendationTierStats[] = [...tierCounts.entries()]
    .map(([tier, counts]) => ({
      tier,
      recommended: counts.recommended,
      adopted: counts.adopted,
      deviated: counts.deviated,
      adoptionRate: rate(counts.adopted, counts.recommended),
    }))
    .sort((left, right) => {
      const rank = (tier: string): number =>
        tier === 'S' ? 0 : tier === 'A' ? 1 : 2
      return rank(left.tier) - rank(right.tier) || left.tier.localeCompare(right.tier)
    })

  deviations.sort(
    (left, right) =>
      right.at.localeCompare(left.at) ||
      left.field.localeCompare(right.field) ||
      left.chosenOptionId.localeCompare(right.chosenOptionId),
  )

  return {
    version: RECOMMENDATION_STATS_VERSION,
    generatedAt: now,
    staleDays,
    tracePaths: [...(options.tracePaths ?? [])],
    totals: {
      recommended,
      adopted,
      deviated,
      adoptionRate: rate(adopted, recommended),
      deviationRate: rate(deviated, recommended),
    },
    byTier,
    targets,
    deviations: deviations.slice(0, MAX_DEVIATIONS),
    deviationCount: deviations.length,
    staleTargets: targets.filter((target) => target.stale).length,
    divergentTargets: targets.filter((target) => target.divergent).length,
  }
}
