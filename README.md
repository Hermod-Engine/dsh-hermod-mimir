<p align="center"><img src="https://raw.githubusercontent.com/Hermod-Engine/.github/main/docs/portal/assets/hermod.jpeg" alt="Hermod logo" width="96" height="96"></p>

# dsh-hermod-mimir

[English](README.md) · [中文](README.zh.md) · [Français](README.fr.md) · [Docs portal](https://hermod-engine.github.io/.github/)

> Pre-release: Hermod 0.1.0 is published on npm (`dsh-hermod@0.1.0` plus seven plugin packages); the beta can still install from local tarballs.

Hermod knowledge base, recommendation service and knowledge-flywheel promotion gate. The current stage (M4-B1 + M5-A + M14-A + M19-B1) includes:

1. Recommending options from **engineer-curated S/A knowledge** for CCS decision nodes;
2. **Read-only search** over Kvasir's B-tier JSONL traces, supporting full text and structured filters (stage / field / error code / executor / tool), explicitly marked with `promotionRequired: true`;
3. **Deterministic B → P promotion** (occurrence count + evidence strength tiers), and **P → A / Rejected human review**;
4. **Component candidate pool**: an LCSC-first local cache (`knowledge/candidates.json`) merged with the contract BOM, for the canvas to search by component selection type and bind a primary selection and alternates;
5. **Supplier quote adapter**: `quoteComponent()` provides structured quotes consistent with a real supplier; currently a deterministic simulator, with the live LCSC API to be integrated once credentials are configured.

Iron rule: **P-tier entries never participate in recommendations**; only promotion entries human-approved as `A` enter the recommendation pool. B-tier traces themselves are never recommended directly.

## Architecture

[![Mimir knowledge tiers and promotion diagram](https://raw.githubusercontent.com/Hermod-Engine/dsh-hermod-mimir/main/docs/diagrams/knowledge-flywheel.en.svg)](https://raw.githubusercontent.com/Hermod-Engine/dsh-hermod-mimir/main/docs/diagrams/knowledge-flywheel.en.svg)

*B → P promotion uses deterministic thresholds; P → A requires human review; only S/A enter recommendations.*

- **Service**: `ctx.provide('hermodKnowledge', MimirService)`, Heimdall calls it on demand via `ctx.get('hermodKnowledge')`.
- **S/A knowledge**: `knowledge/seed.json`, with fields `tier` (only `S` / `A`), `stage`, `field`, `optionId`, `confidence`, `basis`; 11 cold-start seeds in total (S 2 / A 9), covering missing-field decisions for proposal/sourcing/electrical/mechanical/cross_domain/debug.
- **B-tier traces**: reads Kvasir's JSONL, used only for search, promotion-candidate scanning and display.
- **Promotion storage**: `$DSH_HOME/mimir-promotions.json` (`.hermod/mimir-promotions.json` when `DSH_HOME` is absent), written atomically (tmp + rename).
- **Candidate pool**: `knowledge/candidates.json` is an LCSC-first local cache (`source: lcsc`), with `selectionTypes`, attributes, ports, quotes and evidence (URL/fetch time/license). `searchCandidates(query, contractBom)` filters by component selection type (with multi-level prefix matching), text and MPN; contract BOM rows are merged with `source: contract-bom` taking precedence and deduplicated by MPN + manufacturer. Mimir only proposes candidates and alternates; it does not override a locked BOM.
- **Supplier quotes**: `quoteComponent({mpn,manufacturer,quantity,scenario?})` returns `{supplier,scenario,quotes[],retrievedAt,libraryVersion}`. `SimulatedSupplier` in `src/suppliers.ts` derives deterministic price, stock, MOQ and lead time from an MPN + manufacturer hash; scenarios `normal`/`shortage`/`price-spike`/`long-lead`/`no-offer` cover normal, shortage (stock halved, lead time 45+ days, price ×1.2), price spike (×3), long lead time (90+ days) and no offer respectively. The adapter only takes structured input, does not read the canvas and does not access the network; a real LCSC adapter will implement the same interface.
- **Cold-start coverage**: the current 22 candidates cover all 20 built-in component selection types in Heimdall (including mechanical parts and firmware templates); newly added candidates are marked `source: manual` + an explicit `evidence.note` stating "beta seed data, not synced with live stock", without faking supplier quotes.
- **No cross-repository source dependencies**: recommendation requests/results are pure JSON; Heimdall recognizes only the structure and does not import Mimir types.

## Knowledge flywheel

```text
Kvasir B-tier traces
   │  deriveTarget: error code → stage.field (deterministic mapping)
   │  threshold: occurrences >= minOccurrences and distinctDays >= minDistinctDays
   │  evidence strength: low / medium / high (see table below)
   ▼
P tier (promoted, awaiting human review; not recommendable)
   │  mimir_review_promotion(decision = approve | reject)
   ▼
A tier (recommendable)  /  Rejected (permanently not recommendable)
```

### Deterministic mapping

A B-tier record must map to an explicit `stage.field` before it can become a candidate; groups that cannot be mapped to a target are skipped with a reason, without guessing.

| Error code | stage.field |
|---|---|
| `KICAD_MISSING`, `KICAD_EXPORT_FAILED`, `ERC_ERROR`, `ERC_FAILED`, `DRC_ERROR`, `DRC_FAILED`, `DRC_UNCONNECTED`, `DRC_SCHEMATIC_PARITY` | `electrical.netlist` |
| `STRESS_LIMIT_EXCEEDED`, `DEFLECTION_LIMIT_EXCEEDED` | `mechanical.enclosure` |
| `THERMAL_LIMIT_EXCEEDED` | `cross_domain.interfaces` |
| `CADQUERY_MISSING` | `mechanical.enclosure` |
| `MISSING_REF`, `DUPLICATE_REF`, `MISSING_MPN`, `INVALID_QUANTITY` | `sourcing.components` |
| `OUT_OF_ENCLOSURE`, `ENCLOSURE_OVERLAP`, `COMPONENT_OVERLAP`, `CLEARANCE_VIOLATION`, `INVALID_GEOMETRY` | `mechanical.enclosure` |
| Canvas `unresolved:<field>` evidence | `refs.stage` + that field |

### Evidence strength (confidence)

Thresholds scale with configuration; the rules are fully deterministic and explainable:

| Level | Condition |
|---|---|
| `high` | `occurrences >= minOccurrences × 3` and `distinctDays >= max(3, minDistinctDays)` |
| `medium` | `occurrences >= minOccurrences × 2` or `distinctDays >= max(3, minDistinctDays)` |
| `low` | Meets only the minimum promotion threshold |

A candidate's `basis` records the matched rule and the deduplicated number of source tools, so reviewers can judge evidence quality.

### Promotion entry structure

```json
{
  "id": "pm_bdb375dd47fe",
  "tier": "P | A | Rejected",
  "key": "electrical.netlist:KICAD_MISSING",
  "stage": "electrical",
  "field": "netlist",
  "optionId": "manual_supply",
  "confidence": "low",
  "basis": ["Promoted from 3 B-tier trace(s) across 3 day(s)."],
  "symptom": "...",
  "rootCause": "...",
  "countermeasure": "...",
  "occurrences": 3,
  "distinctDays": 3,
  "sourceTraceIds": ["kv_1", "kv_2", "kv_3"],
  "firstSeenAt": "...",
  "lastSeenAt": "...",
  "promotedAt": "...",
  "reviewedAt": "...",
  "reviewedBy": "...",
  "approvedAt": "...",
  "approvedBy": "..."
}
```

`id` is derived from the SHA-1 of `key`; there is only one promotion record per target + error code, and re-running promotion is idempotent.

## Component candidate pool

```ts
searchCandidates(
  { selectionType?: string; text?: string; mpn?: string; limit?: number },
  contractBom?: ContractBomRow[],
): { candidates, count, contractBomRows, libraryVersion }
```

- **Source priority**: contract BOM (locked) > LCSC cache > other sources; only one row is kept per `MPN + manufacturer`.
- **Multi-level selection types**: `sense.temperature` and `sense.temperature.i2c` are mutually compatible (dot-separated prefix), supporting later user subdivisions.
- **Compliance boundary**: the candidate pool stores only structured fields and source references, never whole forum pages; forum sources are fixed at B/P tier and must pass human review before entering A. Currently a local cache; live LCSC sync requires official API credentials (P2-D).
- **Output**: candidates carry `tier`/`confidence`/`source`/`offers`/`evidence`; the canvas only displays and binds them, without changing recommendation gates.

## Tools

| Tool | Purpose |
|---|---|
| `mimir_recommend_decision` | Returns an S/A recommendation by stage + field + candidate options (`found=false` means no match) |
| `mimir_search_traces` | Read-only search over Kvasir B-tier traces; supports `text` / `stage` / `field` / `code` / `executor` / `tool`, with `promotionRequired=true` in results |
| `mimir_knowledge_stats` | Counts curated S/A, promoted P/A/Rejected, and readable B-tier traces |
| `mimir_recommendation_stats` | Read-only knowledge-flywheel metrics: recommendation adoption/deviation, breakdown by tier and target, staleness (`stale`) and divergent targets |
| `mimir_promotion_candidates` | Scans B-tier traces, returns promotion candidates and skipped groups (read-only) |
| `mimir_promote_candidates` | Writes candidates into promotion storage, tier = `P` |
| `mimir_list_promotions` | Lists promotion entries by tier |
| `mimir_review_promotion` | Human review of P: `approve` → `A`, `reject` → `Rejected` |

`mimir_promotion_candidates` / `mimir_promote_candidates` accept temporary overrides of `minOccurrences` and `minDistinctDays`.

## Recommendation rules

1. Match on `stage + field` only (`stage: "*"` acts as a wildcard);
2. Candidate pool = curated `S`/`A` entries + entries with tier `A` in promotion storage; `P` and `Rejected` never participate;
3. `optionId` must appear among the options provided by the decision node;
4. Ordering: `S` before `A`, then by `confidence` (high → medium → low), finally by id;
5. Returns `recommendedOptionId`, `confidence`, `tier`, `basis`, `libraryVersion`.

`libraryVersion` looks like `mimir-seed@0.2.0+A-promotions:1`, allowing direct tracing of whether a recommendation is influenced by promoted knowledge.

Heimdall calls this service after generating a decision node and writes the result into:

```ts
interface DecisionNode {
  recommendedOptionId?: string
  recommendationBasis?: string[]
  recommendationTier?: 'S' | 'A'
}
```

When Mimir is not mounted or the call fails, the gate works as usual and no recommendation is produced.

## Structured search

All filters of `mimir_search_traces` are ANDed:

| Parameter | Semantics |
|---|---|
| `text` | Case-insensitive substring match across symptom / rootCause / countermeasure / evidence |
| `stage` / `field` / `code` | Matched via `deriveTarget`'s deterministic mapping; traces without a target do not match |
| `executor` / `tool` | Exact match on `refs.executor` / `refs.tool` |

Matched records carry `target: { stage, field, code }`, sharing the same mapping as promotion scanning, so that "the classification seen in search" and "the classification used for promotion" cannot diverge. `scanned` is always the number of JSONL lines actually scanned, making corrupted lines easier to spot.

Canvas trace target derivation: records with `refs.action` use `refs.field` first, otherwise fall back to the `unresolved:<field>` evidence; therefore Kvasir's `decision-resolved` records map to `CANVAS_DECISION_RESOLVED` (hyphens in `refs.action` are normalized to underscores), can be searched precisely by `stage` / `field`, and participate in promotion scanning. The same holds for debug traces: `debug-confirmed` records carry `refs.field=debug.confirmed` and map to `CANVAS_DEBUG_CONFIRMED` (`stage=debug`), searchable precisely with `field=debug.confirmed`.

## Knowledge flywheel metrics

`mimir_recommendation_stats` (version `hermod-recommendation-stats@0.1.0`) counts only `decision-resolved` traces that record **both the recommendation and the actual choice**:

- When a decision node carries a recommendation, Kvasir writes `refs.recommendedOptionId` and `refs.recommendationTier`; `refs.optionId` is the engineer's actual choice.
- Outputs `totals{recommended, adopted, deviated, adoptionRate, deviationRate}`, `byTier[]`, `targets[]` (aggregated by `stage/field/code`, including `chosenOptions`, `divergent`, `firstSeenAt/lastSeenAt`, `ageDays`, `stale`), the most recent `deviations[]`, and `staleTargets` / `divergentTargets` counts.
- `staleDays` defaults to 30; tests can inject `now`, while production uses the current time. Metrics only read trace files, without writing to the promotion store or changing recommendation weights.
- `divergent` means multiple choices have appeared for the same target; `stale` means more than the threshold has elapsed since its last occurrence; both are only clues for human review and never automatically rewrite S/A knowledge.

## Service contract

```ts
interface RecommendationRequest {
  stage: string
  field: string
  evidence?: string
  options: { id: string; label: string }[]
}

interface RecommendationResult {
  recommendedOptionId: string
  confidence: 'low' | 'medium' | 'high'
  tier: 'S' | 'A'
  basis: string[]
  libraryVersion: string
}

interface RecommendationStats {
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
  byTier: { tier: string; recommended: number; adopted: number; deviated: number; adoptionRate: number }[]
  targets: {
    stage: string; field: string; code: string
    recommended: number; adopted: number; deviated: number; adoptionRate: number
    chosenOptions: string[]; recommendedOptions: string[]; divergent: boolean
    firstSeenAt: string; lastSeenAt: string; ageDays: number; stale: boolean
  }[]
  deviations: {
    at: string; stage: string; field: string
    recommendedOptionId: string; chosenOptionId: string; tier: string
  }[]
  deviationCount: number
  staleTargets: number
  divergentTargets: number
}
```

## Configuration

| Field | Default | Description |
|---|---|---|
| `knowledgePath` | `knowledge/seed.json` inside the package | Curated S/A knowledge file |
| `tracePaths` | `$DSH_HOME/kvasir-traces.jsonl` (`.hermod/kvasir-traces.jsonl` if absent) | Kvasir file for read-only search |
| `maxTraceRecords` | `200` | Per-search limit |
| `promotionPath` | `$DSH_HOME/mimir-promotions.json` (`.hermod/mimir-promotions.json` if absent) | Promotion storage file |
| `minOccurrences` | `3` | Minimum B-tier occurrences required for promotion |
| `minDistinctDays` | `1` | Minimum distinct days required for promotion |

## Development

```sh
cd dsh-hermod-mimir
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

Test coverage: S/A recommendation, option mismatch, unknown fields, B-tier full-text/structured search (stage/field/code/executor/tool and AND combinations), `promotionRequired`, statistics, invalid knowledge files, DSH execution paths of read-only tools, 3 repeated failures → candidate → P (not recommendable) → idempotent → approved A (recommendable) → rejected Rejected, skipped groups for insufficient thresholds and missing targets, low/medium/high evidence strength tiers, DSH execution paths of the four promotion tools, plus determinism of simulated quotes, the five scenarios, price-scenario comparability and rejection of invalid inputs (19 tests).

## Mounting locally into DSH

```yaml
- insert:
    - id: hermod-mimir
      name: '/absolute/path/to/dsh-hermod-mimir/lib/index.js'
      config:
        tracePaths:
          - '/tmp/dsh-test/kvasir-traces.jsonl'
        promotionPath: '/tmp/dsh-test/mimir-promotions.json'
```

## Verified cross-plugin chain

In a real DSH process (`dsh@0.2.2-rc.5`):

- M4-A: Heimdall blocks `sourcing` → Mimir returns `manual_supply` (tier A) for `powerBudget`; Kvasir writes 6 B-tier traces → Mimir finds `KICAD_MISSING` and marks it `promotionRequired=true`.
- M4-B1: empty knowledge base + 3 `KICAD_MISSING` traces spanning days → `mimir_promotion_candidates` returns `electrical.netlist:KICAD_MISSING` (3 occurrences / 3 days) → after promotion to P the recommendation is still `found=false` → human approval to A → recommendation `found=true`, tier A, `libraryVersion=b1-e2e@0.1.0+A-promotions:1` → Heimdall's `electrical` decision node automatically carries the same recommendation; the promotion file on disk conforms to `mimir-promotions@1`.
- M5-A: the same trace matches precisely via `code=KICAD_MISSING`, `stage=electrical`, `field=netlist` and `tool=thor_export_step`, while `executor=magni` and conflicting combinations return 0; matched records carry a consistent `target`, and the promotion candidate has `confidence=medium` with `basis` stating the evidence strength rule.
- M19-B1: in a real DSH, after the canvas binds ESP32-S3 (quantity 1000) and calls `canvas.quotes.refresh`, `shortage` returns stock 500, lead time 45 days, unit price 22.12, with BOM risks `INSUFFICIENT_STOCK` + `LONG_LEAD_TIME`; `normal` returns stock 2484, lead time 6 days, with risks cleared; `price-spike` unit price 55.29 (3×); `no-offer` returns empty quotes and triggers `NO_OFFER`.

## Next steps

- Add cross-evidence of toolchain success/failure combinations to promotion candidates (currently only failure traces are counted);
- Migrate S/A knowledge and promotion records into a versionable knowledge package;
- LCSC Open API adapter: credentials read only from environment variables, server-side calls, caching and redaction, with the same interface as the simulator;
- Once the real KiCad/CadQuery toolchain is integrated, expand the mapping table with real error codes.
