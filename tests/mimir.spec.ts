import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { Config } from '../src/config.js'
import { KnowledgeBase, MimirKnowledgeError } from '../src/knowledge.js'
import { MimirPromotionError } from '../src/promotions.js'
import {
  createKnowledgeStatsTool,
  createListPromotionsTool,
  createPromotionCandidatesTool,
  createPromoteCandidatesTool,
  createRecommendDecisionTool,
  createReviewPromotionTool,
  createSearchTracesTool,
} from '../src/tools.js'

const SEED_PATH = fileURLToPath(new URL('../knowledge/seed.json', import.meta.url))
const CANDIDATE_PATH = fileURLToPath(new URL('../knowledge/candidates.json', import.meta.url))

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

function emptyKnowledge(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mimir-kb-'))
  const path = join(dir, 'knowledge.json')
  writeFileSync(path, JSON.stringify({ version: 'test@1', entries: [] }), 'utf8')
  return path
}

const OPTIONS = [
  { id: 'manual_supply', label: '手工补充' },
  { id: 'defer_with_risk', label: '标记风险后延期' },
]

function traceLine(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    id: 'kv_1',
    at: '2026-12-03T00:00:00.000Z',
    tier: 'B',
    source: 'executor',
    symptom: 'thor/thor_export_step failed: KICAD_MISSING.',
    rootCause: 'kicad-cli not found.',
    countermeasure: 'Install KiCad (kicad-cli) or use a non-KiCad fallback, then retry.',
    evidence: ['KICAD_MISSING: kicad-cli not found.'],
    refs: { executor: 'thor', tool: 'thor_export_step' },
    ...overrides,
  })
}

function executorLine(
  id: string,
  at: string,
  code: string,
  executor: string,
  tool: string,
): string {
  return traceLine({
    id,
    at,
    symptom: `${executor}/${tool} failed: ${code}.`,
    evidence: [`${code}: ${code} detail.`],
    refs: { executor, tool },
  })
}

function exec(): ToolRunContext {
  return { signal: new AbortController().signal } as unknown as ToolRunContext
}

describe('KnowledgeBase', () => {
  it('recommends only curated S/A entries that match offered options', () => {
    const kb = new KnowledgeBase(makeConfig())
    const options = [
      { id: 'manual_supply', label: '手工补充' },
      { id: 'defer_with_risk', label: '标记风险后延期' },
    ]

    const power = kb.recommend({
      stage: 'sourcing',
      field: 'powerBudget',
      options,
    })
    expect(power?.recommendedOptionId).toBe('manual_supply')
    expect(power?.tier).toBe('A')
    expect(power?.confidence).toBe('high')

    const components = kb.recommend({ stage: 'sourcing', field: 'components', options })
    expect(components?.tier).toBe('S')

    expect(
      kb.recommend({
        stage: 'sourcing',
        field: 'powerBudget',
        options: [{ id: 'defer_with_risk', label: '延期' }],
      }),
    ).toBeUndefined()

    expect(
      kb.recommend({ stage: 'sourcing', field: 'unknown', options }),
    ).toBeUndefined()
  })

  it('searches B-tier traces read-only and requires promotion', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mimir-'))
    const tracePath = join(dir, 'traces.jsonl')
    writeFileSync(
      tracePath,
      [
        traceLine(),
        traceLine({
          id: 'kv_2',
          at: '2026-12-03T01:00:00.000Z',
          symptom: 'magni/magni_interference_check failed: OUT_OF_ENCLOSURE.',
          rootCause: 'J1 outside enclosure.',
          countermeasure: 'Move J1 inside the enclosure.',
          evidence: ['OUT_OF_ENCLOSURE: J1 outside enclosure.'],
          refs: { executor: 'magni', tool: 'magni_interference_check' },
        }),
        '{malformed',
      ].join('\n'),
      'utf8',
    )

    const kb = new KnowledgeBase(makeConfig({ tracePaths: [tracePath] }))
    const result = kb.searchTraces({ text: 'KICAD', limit: 10 })

    expect(result.promotionRequired).toBe(true)
    expect(result.scanned).toBe(3)
    expect(result.records).toHaveLength(1)
    expect(result.records[0]?.symptom).toContain('KICAD_MISSING')

    expect(kb.searchTraces({ limit: 10 }).records).toHaveLength(2)
    expect(kb.searchTraces({ limit: 1 }).records).toHaveLength(1)

    // Structured filters use the same deterministic target as promotion.
    const byCode = kb.searchTraces({ code: 'OUT_OF_ENCLOSURE', limit: 10 })
    expect(byCode.records).toHaveLength(1)
    expect(byCode.records[0]?.target).toEqual({
      stage: 'mechanical',
      field: 'enclosure',
      code: 'OUT_OF_ENCLOSURE',
    })
    expect(kb.searchTraces({ stage: 'electrical', limit: 10 }).records).toHaveLength(1)
    expect(kb.searchTraces({ field: 'netlist', limit: 10 }).records).toHaveLength(1)
    expect(kb.searchTraces({ executor: 'magni', limit: 10 }).records).toHaveLength(1)
    expect(kb.searchTraces({ tool: 'thor_export_step', limit: 10 }).records).toHaveLength(1)
    expect(
      kb.searchTraces({ stage: 'electrical', code: 'OUT_OF_ENCLOSURE', limit: 10 }).records,
    ).toHaveLength(0)
    expect(kb.searchTraces({ code: 'UNKNOWN', limit: 10 }).records).toHaveLength(0)
  })

  it('targets resolved canvas decisions through refs.field', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mimir-'))
    const tracePath = join(dir, 'traces.jsonl')
    writeFileSync(
      tracePath,
      `${JSON.stringify({
        id: 'kv_canvas_1',
        at: '2026-12-03T02:00:00.000Z',
        tier: 'B',
        source: 'canvas',
        symptom: 'Decision dn_1 answered on canvas cv_1: manual_supply.',
        rootCause: '字段 powerBudget 缺失或为空。',
        countermeasure: 'Re-run the stage gate to validate field powerBudget.',
        evidence: ['state=Draft', 'revision=3', 'resolved:powerBudget=manual_supply'],
        refs: {
          canvasId: 'cv_1',
          action: 'decision-resolved',
          stage: 'sourcing',
          state: 'Draft',
          nodeId: 'dn_1',
          field: 'powerBudget',
          optionId: 'manual_supply',
        },
      })}\n`,
      'utf8',
    )

    const kb = new KnowledgeBase(makeConfig({ tracePaths: [tracePath] }))
    const result = kb.searchTraces({
      stage: 'sourcing',
      field: 'powerBudget',
      code: 'CANVAS_DECISION_RESOLVED',
      limit: 10,
    })

    expect(result.records).toHaveLength(1)
    expect(result.records[0]?.target).toEqual({
      stage: 'sourcing',
      field: 'powerBudget',
      code: 'CANVAS_DECISION_RESOLVED',
    })
  })

  it('derives a debug target from a confirmed debug trace', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mimir-debug-'))
    const tracePath = join(dir, 'traces.jsonl')
    writeFileSync(
      tracePath,
      `${JSON.stringify({
        id: 'kv_debug',
        at: '2026-12-03T00:10:00.000Z',
        tier: 'B',
        source: 'canvas',
        symptom: 'USB 供电不稳',
        rootCause: '量测供电电压、纹波与地回路',
        countermeasure: '示波器测得 5.02V',
        evidence: ['debug:dbg_1'],
        refs: {
          canvasId: 'cv_1',
          action: 'debug-confirmed',
          stage: 'debug',
          state: 'Draft',
          caseId: 'dbg_1',
          field: 'debug.confirmed',
          candidateCardIds: 'dc_power,dc_mcu',
        },
      })}\n`,
      'utf8',
    )

    const kb = new KnowledgeBase(makeConfig({ tracePaths: [tracePath] }))
    const result = kb.searchTraces({ code: 'CANVAS_DEBUG_CONFIRMED', limit: 10 })
    expect(result.records).toHaveLength(1)
    expect(result.records[0]?.target).toEqual({
      stage: 'debug',
      field: 'debug.confirmed',
      code: 'CANVAS_DEBUG_CONFIRMED',
    })
  })

  it('reports tier counts and trace counts', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mimir-'))
    const tracePath = join(dir, 'traces.jsonl')
    writeFileSync(tracePath, `${traceLine()}\n${traceLine({ id: 'kv_2' })}\n`, 'utf8')

    const stats = new KnowledgeBase(makeConfig({ tracePaths: [tracePath] })).stats()
    expect(stats.version).toBe('mimir-seed@0.2.0')
    expect(stats.entriesByTier.S).toBe(2)
    expect(stats.entriesByTier.A).toBe(9)
    expect(stats.traceCount).toBe(2)
  })

  it('fails loudly on an invalid knowledge file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mimir-'))
    const knowledgePath = join(dir, 'bad.json')
    writeFileSync(knowledgePath, JSON.stringify({ version: 'x', entries: [{ id: 'bad' }] }))

    const kb = new KnowledgeBase(makeConfig({ knowledgePath }))
    expect(() => kb.stats()).toThrowError(MimirKnowledgeError)
  })
})

describe('B -> P -> A promotion gate', () => {
  it('promotes repeated KICAD_MISSING traces to P and only recommends after approval', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mimir-promo-'))
    const tracePath = join(dir, 'traces.jsonl')
    writeFileSync(
      tracePath,
      [
        traceLine({ id: 'kv_1', at: '2026-12-01T00:00:00.000Z' }),
        traceLine({ id: 'kv_2', at: '2026-12-02T00:00:00.000Z' }),
        traceLine({ id: 'kv_3', at: '2026-12-03T00:00:00.000Z' }),
      ].join('\n'),
      'utf8',
    )

    const kb = new KnowledgeBase(
      makeConfig({ knowledgePath: emptyKnowledge(), tracePaths: [tracePath] }),
    )
    const request = { stage: 'electrical', field: 'netlist', options: OPTIONS }

    // B traces and unpersisted candidates are never recommendation evidence.
    expect(kb.recommend(request)).toBeUndefined()

    const scan = kb.promotionCandidates()
    expect(scan.candidates).toHaveLength(1)
    expect(scan.candidates[0]).toMatchObject({
      key: 'electrical.netlist:KICAD_MISSING',
      stage: 'electrical',
      field: 'netlist',
      optionId: 'manual_supply',
      occurrences: 3,
      distinctDays: 3,
      confidence: 'medium',
      sourceTraceIds: ['kv_1', 'kv_2', 'kv_3'],
    })
    expect(scan.candidates[0]?.basis).toContain(
      'Evidence strength: medium (medium: >=6 occurrences or >=3 days).',
    )
    expect(kb.recommend(request)).toBeUndefined()

    const first = kb.promoteCandidates()
    expect(first.promotionPath).toBe(kb.promotionPath)
    expect(first.promoted).toHaveLength(1)
    expect(first.promoted[0]?.tier).toBe('P')
    expect(first.promoted[0]?.id).toMatch(/^pm_[0-9a-f]{12}$/)
    expect(kb.recommend(request)).toBeUndefined()

    // Repeated promotion is idempotent for already recorded keys.
    expect(kb.promoteCandidates().promoted).toHaveLength(0)
    expect(kb.listPromotions('P')).toHaveLength(1)

    const id = first.promoted[0]?.id as string
    const approved = kb.reviewPromotion(id, 'approve', 'alice')
    expect(approved.tier).toBe('A')
    expect(approved.approvedBy).toBe('alice')
    expect(approved.reviewedAt).toBeDefined()

    const recommendation = kb.recommend(request)
    expect(recommendation?.recommendedOptionId).toBe('manual_supply')
    expect(recommendation?.tier).toBe('A')
    expect(recommendation?.libraryVersion).toBe('test@1+A-promotions:1')

    expect(kb.stats().promotions).toEqual({ P: 0, A: 1, Rejected: 0 })
    expect(() => kb.reviewPromotion(id, 'approve', 'alice')).toThrowError(MimirPromotionError)
  })

  it('skips below-threshold and untargeted groups, and rejected entries never recommend', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mimir-promo-'))
    const tracePath = join(dir, 'traces.jsonl')
    writeFileSync(
      tracePath,
      [
        // Two occurrences: below the default minOccurrences of 3.
        traceLine({
          id: 'kv_ref_1',
          at: '2026-12-01T00:00:00.000Z',
          symptom: 'thor/thor_lint_bom failed: MISSING_REF.',
          evidence: ['MISSING_REF: J1 has no reference.'],
          refs: { executor: 'thor', tool: 'thor_lint_bom' },
        }),
        traceLine({
          id: 'kv_ref_2',
          at: '2026-12-02T00:00:00.000Z',
          symptom: 'thor/thor_lint_bom failed: MISSING_REF.',
          evidence: ['MISSING_REF: J1 has no reference.'],
          refs: { executor: 'thor', tool: 'thor_lint_bom' },
        }),
        // Three occurrences: promotable to mechanical/enclosure.
        traceLine({
          id: 'kv_enc_1',
          at: '2026-12-01T00:00:00.000Z',
          symptom: 'magni/magni_interference_check failed: OUT_OF_ENCLOSURE.',
          evidence: ['OUT_OF_ENCLOSURE: J1 outside enclosure.'],
          refs: { executor: 'magni', tool: 'magni_interference_check' },
        }),
        traceLine({
          id: 'kv_enc_2',
          at: '2026-12-02T00:00:00.000Z',
          symptom: 'magni/magni_interference_check failed: OUT_OF_ENCLOSURE.',
          evidence: ['OUT_OF_ENCLOSURE: J1 outside enclosure.'],
          refs: { executor: 'magni', tool: 'magni_interference_check' },
        }),
        traceLine({
          id: 'kv_enc_3',
          at: '2026-12-03T00:00:00.000Z',
          symptom: 'magni/magni_interference_check failed: OUT_OF_ENCLOSURE.',
          evidence: ['OUT_OF_ENCLOSURE: J1 outside enclosure.'],
          refs: { executor: 'magni', tool: 'magni_interference_check' },
        }),
        // No deterministic target: must be skipped, not guessed.
        traceLine({
          id: 'kv_unknown_1',
          at: '2026-12-03T00:00:00.000Z',
          symptom: 'something failed: WEIRD_FAILURE.',
          evidence: ['WEIRD_FAILURE: unknown.'],
          refs: { executor: 'thor', tool: 'thor_check_environment' },
        }),
      ].join('\n'),
      'utf8',
    )

    const kb = new KnowledgeBase(
      makeConfig({ knowledgePath: emptyKnowledge(), tracePaths: [tracePath] }),
    )
    const scan = kb.promotionCandidates()
    expect(scan.recordCount).toBe(6)
    expect(scan.candidates.map((candidate) => candidate.key)).toEqual([
      'mechanical.enclosure:OUT_OF_ENCLOSURE',
    ])
    expect(scan.skipped.map((group) => group.key).sort()).toEqual([
      'sourcing.components:MISSING_REF',
      'untargeted:WEIRD_FAILURE',
    ])

    const promoted = kb.promoteCandidates().promoted
    expect(promoted).toHaveLength(1)
    const id = promoted[0]?.id as string
    const rejected = kb.reviewPromotion(id, 'reject', 'bob')
    expect(rejected.tier).toBe('Rejected')
    expect(rejected.reviewedBy).toBe('bob')

    expect(
      kb.recommend({ stage: 'mechanical', field: 'enclosure', options: OPTIONS }),
    ).toBeUndefined()
    expect(kb.stats().promotions).toEqual({ P: 0, A: 0, Rejected: 1 })
  })

  it('grades evidence strength deterministically from occurrences and day span', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mimir-promo-'))
    const tracePath = join(dir, 'traces.jsonl')
    const lines: string[] = []

    // Same-day repetition: minimum thresholds only -> low.
    for (let index = 0; index < 3; index += 1) {
      lines.push(
        executorLine(
          `kv_low_${index}`,
          '2026-12-01T00:00:00.000Z',
          'KICAD_MISSING',
          'thor',
          'thor_export_step',
        ),
      )
    }
    // Three occurrences across three days -> medium.
    for (let index = 0; index < 3; index += 1) {
      lines.push(
        executorLine(
          `kv_medium_${index}`,
          `2026-12-0${index + 1}T00:00:00.000Z`,
          'OUT_OF_ENCLOSURE',
          'magni',
          'magni_interference_check',
        ),
      )
    }
    // Nine occurrences across three days -> high.
    for (let index = 0; index < 9; index += 1) {
      lines.push(
        executorLine(
          `kv_high_${index}`,
          `2026-12-0${(index % 3) + 1}T00:00:00.000Z`,
          'MISSING_REF',
          'thor',
          'thor_lint_bom',
        ),
      )
    }
    // A single occurrence is still below the promotion threshold.
    lines.push(
      executorLine(
        'kv_below_0',
        '2026-12-03T00:00:00.000Z',
        'CADQUERY_MISSING',
        'magni',
        'magni_check_environment',
      ),
    )

    writeFileSync(tracePath, lines.join('\n'), 'utf8')
    const kb = new KnowledgeBase(
      makeConfig({ knowledgePath: emptyKnowledge(), tracePaths: [tracePath] }),
    )
    const confidence = Object.fromEntries(
      kb.promotionCandidates().candidates.map((candidate) => [
        candidate.code,
        candidate.confidence,
      ]),
    )
    expect(confidence).toEqual({
      KICAD_MISSING: 'low',
      OUT_OF_ENCLOSURE: 'medium',
      MISSING_REF: 'high',
    })

    const skipped = kb.promotionCandidates().skipped
    expect(skipped.find((group) => group.key.includes('CADQUERY_MISSING'))?.reason).toContain(
      'below minOccurrences',
    )
  })
})

describe('Mimir tools', () => {
  it('exposes recommendation, trace search, and stats as DSH tools', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mimir-'))
    const tracePath = join(dir, 'traces.jsonl')
    writeFileSync(tracePath, `${traceLine()}\n`, 'utf8')

    const knowledge = new KnowledgeBase(makeConfig({ tracePaths: [tracePath] }))
    const deps = { knowledge }

    const recommendTool = createRecommendDecisionTool(deps)
    const found = (await recommendTool.execute(
      {
        stage: 'sourcing',
        field: 'components',
        options: [{ id: 'manual_supply', label: '手工补充' }],
      },
      exec(),
    )) as { found: boolean; recommendation?: { optionId: string; tier: string } }
    expect(found.found).toBe(true)
    expect(found.recommendation?.optionId).toBe('manual_supply')
    expect(found.recommendation?.tier).toBe('S')

    const missing = (await recommendTool.execute(
      {
        stage: 'sourcing',
        field: 'unknown',
        options: [{ id: 'manual_supply', label: '手工补充' }],
      },
      exec(),
    )) as { found: boolean }
    expect(missing.found).toBe(false)

    const searchTool = createSearchTracesTool(deps)
    const search = (await searchTool.execute({ text: 'KICAD' }, exec())) as {
      count: number
      promotionRequired: boolean
    }
    expect(search.count).toBe(1)
    expect(search.promotionRequired).toBe(true)

    const structured = (await searchTool.execute({ code: 'KICAD_MISSING' }, exec())) as {
      count: number
      records: { target?: { stage: string; field: string; code: string } }[]
    }
    expect(structured.count).toBe(1)
    expect(structured.records[0]?.target).toEqual({
      stage: 'electrical',
      field: 'netlist',
      code: 'KICAD_MISSING',
    })

    const statsTool = createKnowledgeStatsTool(deps)
    const stats = (await statsTool.execute({}, exec())) as {
      entriesByTier: { S: number; A: number }
      traceCount: number
    }
    expect(stats.entriesByTier.S).toBe(2)
    expect(stats.entriesByTier.A).toBe(9)
    expect(stats.traceCount).toBe(1)
    expect((stats as { promotions?: { P: number } }).promotions?.P).toBe(0)
  })

  it('exposes the B -> P -> A gate as DSH tools', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mimir-'))
    const tracePath = join(dir, 'traces.jsonl')
    writeFileSync(
      tracePath,
      [
        traceLine({ id: 'kv_1', at: '2026-12-01T00:00:00.000Z' }),
        traceLine({ id: 'kv_2', at: '2026-12-02T00:00:00.000Z' }),
        traceLine({ id: 'kv_3', at: '2026-12-03T00:00:00.000Z' }),
      ].join('\n'),
      'utf8',
    )
    const knowledge = new KnowledgeBase(
      makeConfig({ knowledgePath: emptyKnowledge(), tracePaths: [tracePath] }),
    )
    const deps = { knowledge }

    const scan = (await createPromotionCandidatesTool(deps).execute({}, exec())) as {
      candidates: { key: string; occurrences: number }[]
      skipped: unknown[]
      promotionPath: string
    }
    expect(scan.candidates).toHaveLength(1)
    expect(scan.candidates[0]?.key).toBe('electrical.netlist:KICAD_MISSING')
    expect(scan.candidates[0]?.occurrences).toBe(3)
    expect(scan.skipped).toHaveLength(0)
    expect(scan.promotionPath).toBe(knowledge.promotionPath)

    const promoted = (await createPromoteCandidatesTool(deps).execute({}, exec())) as {
      promoted: { id: string; tier: string }[]
      candidateCount: number
    }
    expect(promoted.candidateCount).toBe(1)
    expect(promoted.promoted[0]?.tier).toBe('P')

    const listed = (await createListPromotionsTool(deps).execute(
      { tier: 'P' },
      exec(),
    )) as { count: number; entries: { id: string }[] }
    expect(listed.count).toBe(1)

    const id = promoted.promoted[0]?.id as string
    const reviewed = (await createReviewPromotionTool(deps).execute(
      { id, decision: 'approve', reviewer: 'carol' },
      exec(),
    )) as { passed: boolean; entry?: { tier: string; approvedBy?: string } }
    expect(reviewed.passed).toBe(true)
    expect(reviewed.entry?.tier).toBe('A')
    expect(reviewed.entry?.approvedBy).toBe('carol')

    const failed = (await createReviewPromotionTool(deps).execute(
      { id: 'pm_missing', decision: 'reject' },
      exec(),
    )) as { passed: boolean; reason?: string }
    expect(failed.passed).toBe(false)
    expect(failed.reason).toContain('does not exist')
  })
})
