import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { Config } from '../src/config.js'
import type { TraceRecord } from '../src/contracts.js'
import { KnowledgeBase } from '../src/knowledge.js'
import {
  DEFAULT_STALE_DAYS,
  RECOMMENDATION_STATS_VERSION,
  computeRecommendationStats,
} from '../src/metrics.js'
import { createRecommendationStatsTool } from '../src/tools.js'

const SEED_PATH = fileURLToPath(new URL('../knowledge/seed.json', import.meta.url))
const CANDIDATE_PATH = fileURLToPath(new URL('../knowledge/candidates.json', import.meta.url))
const NOW = '2026-12-08T00:00:00.000Z'

function makeConfig(overrides: Partial<Config> = {}): Config {
  return {
    knowledgePath: SEED_PATH,
    tracePaths: [],
    maxTraceRecords: 200,
    candidatePath: CANDIDATE_PATH,
    promotionPath: join(mkdtempSync(join(tmpdir(), 'mimir-promos-')), 'promotions.json'),
    minOccurrences: 3,
    minDistinctDays: 1,
    ...overrides,
  }
}

function decisionTrace(
  id: string,
  at: string,
  stage: string,
  field: string,
  recommendedOptionId: string,
  chosenOptionId: string,
  tier: 'S' | 'A',
): TraceRecord {
  return {
    id,
    at,
    tier: 'B',
    source: 'canvas',
    symptom: `Decision ${id} answered on canvas cv_1.`,
    rootCause: 'Clarification required.',
    countermeasure: 'Re-run the stage gate.',
    evidence: ['state=Draft'],
    refs: {
      canvasId: 'cv_1',
      action: 'decision-resolved',
      stage,
      field,
      optionId: chosenOptionId,
      recommendedOptionId,
      recommendationTier: tier,
    },
  }
}

const RECORDS: TraceRecord[] = [
  decisionTrace('kv_1', '2026-11-01T00:00:00.000Z', 'sourcing', 'powerBudget', 'manual_supply', 'manual_supply', 'A'),
  decisionTrace('kv_2', '2026-11-02T00:00:00.000Z', 'sourcing', 'powerBudget', 'manual_supply', 'defer_with_risk', 'A'),
  decisionTrace('kv_3', '2026-11-05T00:00:00.000Z', 'sourcing', 'components', 'manual_supply', 'manual_supply', 'S'),
  decisionTrace('kv_4', '2026-12-01T00:00:00.000Z', 'electrical', 'netlist', 'add_adapter', 'add_adapter', 'S'),
]

describe('recommendation flywheel metrics', () => {
  it('computes adoption, deviation, divergence and staleness deterministically', () => {
    const stats = computeRecommendationStats(RECORDS, {
      tracePaths: ['/tmp/traces.jsonl'],
      now: NOW,
      staleDays: 30,
    })

    expect(stats.version).toBe(RECOMMENDATION_STATS_VERSION)
    expect(stats.generatedAt).toBe(NOW)
    expect(stats.staleDays).toBe(30)
    expect(stats.tracePaths).toEqual(['/tmp/traces.jsonl'])
    expect(stats.totals).toEqual({
      recommended: 4,
      adopted: 3,
      deviated: 1,
      adoptionRate: 0.75,
      deviationRate: 0.25,
    })
    expect(stats.byTier).toEqual([
      { tier: 'S', recommended: 2, adopted: 2, deviated: 0, adoptionRate: 1 },
      { tier: 'A', recommended: 2, adopted: 1, deviated: 1, adoptionRate: 0.5 },
    ])

    expect(stats.targets.map((target) => [target.stage, target.field])).toEqual([
      ['electrical', 'netlist'],
      ['sourcing', 'components'],
      ['sourcing', 'powerBudget'],
    ])
    const power = stats.targets.find((target) => target.field === 'powerBudget')
    expect(power).toMatchObject({
      code: 'CANVAS_DECISION_RESOLVED',
      recommended: 2,
      adopted: 1,
      deviated: 1,
      adoptionRate: 0.5,
      chosenOptions: ['defer_with_risk', 'manual_supply'],
      recommendedOptions: ['manual_supply'],
      divergent: true,
      stale: true,
    })
    expect(power?.ageDays).toBe(36)
    const netlist = stats.targets.find((target) => target.field === 'netlist')
    expect(netlist?.stale).toBe(false)
    expect(netlist?.ageDays).toBe(7)

    expect(stats.deviationCount).toBe(1)
    expect(stats.deviations).toEqual([
      {
        at: '2026-11-02T00:00:00.000Z',
        stage: 'sourcing',
        field: 'powerBudget',
        recommendedOptionId: 'manual_supply',
        chosenOptionId: 'defer_with_risk',
        tier: 'A',
      },
    ])
    expect(stats.staleTargets).toBe(2)
    expect(stats.divergentTargets).toBe(1)
  })

  it('ignores traces without a recommendation or a chosen option', () => {
    const ignored: TraceRecord[] = [
      {
        ...decisionTrace('kv_x', NOW, 'sourcing', 'powerBudget', 'manual_supply', 'manual_supply', 'A'),
        refs: { action: 'decision-resolved', stage: 'sourcing', field: 'powerBudget', optionId: 'manual_supply' },
      },
      {
        ...decisionTrace('kv_y', NOW, 'sourcing', 'powerBudget', 'manual_supply', 'manual_supply', 'A'),
        refs: { action: 'advance', stage: 'sourcing', field: 'powerBudget', recommendedOptionId: 'manual_supply', recommendationTier: 'A' },
      },
      {
        ...decisionTrace('kv_z', NOW, 'sourcing', 'powerBudget', 'manual_supply', 'manual_supply', 'A'),
        refs: { executor: 'thor', tool: 'thor_export_step' },
      },
    ]

    const stats = computeRecommendationStats(ignored, { now: NOW })
    expect(stats.totals.recommended).toBe(0)
    expect(stats.targets).toEqual([])
    expect(stats.staleDays).toBe(DEFAULT_STALE_DAYS)
  })

  it('exposes the metrics as a DSH tool over the trace files', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mimir-metrics-'))
    const tracePath = join(dir, 'traces.jsonl')
    writeFileSync(
      tracePath,
      [...RECORDS.map((record) => JSON.stringify(record)), JSON.stringify({ nope: true })].join('\n'),
      'utf8',
    )
    const knowledge = new KnowledgeBase(makeConfig({ tracePaths: [tracePath] }))
    const tool = createRecommendationStatsTool({ knowledge })
    const result = (await tool.execute(
      { staleDays: 30 },
      { signal: new AbortController().signal } as unknown as ToolRunContext,
    )) as { totals: { recommended: number; adopted: number }; staleTargets: number; tracePaths: string[] }

    expect(result.totals).toMatchObject({ recommended: 4, adopted: 3 })
    expect(result.staleTargets).toBe(2)
    expect(result.tracePaths).toEqual([tracePath])
  })
})
