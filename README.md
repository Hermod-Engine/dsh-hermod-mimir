<p align="center"><img src="https://raw.githubusercontent.com/Hermod-Engine/.github/main/docs/portal/assets/hermod.jpeg" alt="Hermod logo" width="96" height="96"></p>

# dsh-hermod-mimir — Hermod knowledge base

[English](README.md) · [中文](README.zh.md) · [Français](README.fr.md) · [Docs portal](https://hermod-engine.github.io/.github/)

> Pre-release: `dsh-hermod@0.1.0` is published on npm as part of the Hermod bundle.

Mimir makes Hermod's design decisions more informed over time without ever letting unverified data leak into recommendations. It supplies a curated component candidate pool, recommends options for decision cards from S/A knowledge, searches local traces, manages a review-gated promotion workflow and simulates supplier quotes.

## What it does for you

- **Offers component candidates.** A local pool of 22 parts covers all 20 built-in selection types (MCU, sensors, power, interfaces, enclosure, firmware, etc.), with attributes, ports, package/manual flags and seed notes. Filtering supports type (including multi-level prefixes), text and MPN, and merges contract BOM rows first.
- **Recommends only trustworthy options.** Recommendations come exclusively from curated S/A entries and B-tier promotions that a human approved as A. Each recommendation carries tier, confidence, basis and downstream executor checks. Pending (P) entries and raw B-tier traces never enter recommendations.
- **Searches traces deterministically.** `mimir_search_traces` filters local traces by `stage`, `field`, `code`, `executor` and `tool` (AND semantics), attaches a promotion target consistent with promotion rules, and marks B-tier results `promotionRequired`.
- **Runs a review-gated promotion cycle.** B → P uses deterministic thresholds (`minOccurrences`, `minDistinctDays`) and evidence strength (low/medium/high based on occurrences and distinct-day span) with the rule written into `basis`. P → A/Rejected requires human review through `mimir_review_promotion`.
- **Measures recommendation quality.** Adoption metrics report how often recommendations were followed overall, by tier (S/A), by target and by chosen option, plus divergent decisions, age and staleness — all read-only and deterministic.
- **Simulates supplier quotes.** Deterministic prices, stock, MOQ and lead times from MPN/manufacturer hashes across five scenarios (`normal`, `shortage`, `price-spike`, `long-lead`, `no-offer`), ready to be replaced by a real supplier adapter later.

## Architecture at a glance

[![Mimir knowledge flywheel](https://raw.githubusercontent.com/Hermod-Engine/dsh-hermod-mimir/main/docs/diagrams/knowledge-flywheel.en.svg)](https://raw.githubusercontent.com/Hermod-Engine/dsh-hermod-mimir/main/docs/diagrams/knowledge-flywheel.en.svg)

*Curated candidates, S/A recommendations, trace search, promotion gates, adoption metrics and simulated quotes.*

## Use it from the canvas

- Selection panels show candidates from Mimir, with recommendation marks on decision cards.
- After a debug session or decision, the **Knowledge flywheel** panel shows read-only adoption metrics and divergent decisions.
- BOM panels display simulated supplier quotes and mark stock/lead-time risks.

## Tools

| Tool | Purpose |
| --- | --- |
| `mimir_recommend_decision` | Recommend options for a decision from S/A knowledge |
| `mimir_search_traces` | Structured AND search over local traces with promotion targets |
| `mimir_knowledge_stats` | Curated knowledge counts by tier and type |
| `mimir_recommendation_stats` | Read-only adoption/divergence metrics with staleness |
| `mimir_promotion_candidates` | List B-tier clusters meeting promotion thresholds |
| `mimir_promote_candidates` | Promote eligible traces from B to pending P |
| `mimir_list_promotions` | List pending/reviewed promotions |
| `mimir_review_promotion` | Human review: approve as A or reject a pending promotion |

## Configuration

| Field | Default | Description |
| --- | --- | --- |
| `knowledgePath` | `knowledge/seed.json` in the package | Curated S/A knowledge file |
| `tracePaths` | `$DSH_HOME/kvasir-traces.jsonl` (fallback `.hermod/kvasir-traces.jsonl`) | Kvasir file for read-only search |
| `maxTraceRecords` | `200` | Per-search result limit |
| `promotionPath` | `$DSH_HOME/mimir-promotions.json` (fallback `.hermod/mimir-promotions.json`) | Promotion storage file |
| `minOccurrences` | `3` | Minimum B-tier occurrences for promotion |
| `minDistinctDays` | `1` | Minimum distinct days for promotion |

## Limits

- No live distributor API is connected yet: the candidate pool is local seed data, and prices/stock/lead times are deterministic simulations. Verify before purchasing.
- Promotion is rule-based plus human review; there is no automatic A-tier promotion.
- Recommendation rules are explainable and deterministic, not a learned ranking model.
- Level P entries are never used for recommendations.

## Development

```sh
cd dsh-hermod-mimir
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

See [Status and limits](https://github.com/Hermod-Engine/.github/blob/main/docs/status.md) and the [documentation portal](https://hermod-engine.github.io/.github/).
