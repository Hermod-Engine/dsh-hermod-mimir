<p align="center"><img src="https://raw.githubusercontent.com/Hermod-Engine/.github/main/docs/portal/assets/hermod.jpeg" alt="Hermod logo" width="96" height="96"></p>

# dsh-hermod-mimir

[English](README.md) · [中文](README.zh.md) · [Français](README.fr.md) · [Docs portal](https://hermod-engine.github.io/.github/)

> 预发布：Hermod 0.1.0 已发布到 npm（`dsh-hermod@0.1.0` 及七个插件包）；内测仍可通过本地 tarball 安装。

Hermod 知识库、推荐服务与知识飞轮晋升门禁。当前阶段（M4-B1 + M5-A + M14-A + M19-B1）包含：

1. 从**工程师策展的 S/A 知识**中为 CCS 决策节点推荐选项；
2. **只读检索** Kvasir 的 B 级 JSONL 留痕，支持全文与结构化过滤（stage / field / 错误码 / executor / tool），并显式标记 `promotionRequired: true`；
3. **确定性的 B → P 晋升**（重复次数 + 证据强度分档），以及 **P → A / Rejected 人工审核**；
4. **候选器件池**：LCSC 优先的本地缓存（`knowledge/candidates.json`）与契约 BOM 合并，供画布按选型类型检索、绑定主选型与替代料；
5. **供应商报价适配器**：`quoteComponent()` 提供与真实供应商一致的结构化报价；当前为确定性模拟器，立创实时 API 待凭证配置后接入。

铁律：**P 级条目永远不参与推荐**；只有人工批准为 `A` 的晋升条目才会进入推荐池。B 级留痕本身也从不直接推荐。

## 架构

[![Mimir 知识分档与晋升图](https://raw.githubusercontent.com/Hermod-Engine/dsh-hermod-mimir/main/docs/diagrams/knowledge-flywheel.zh.svg)](https://raw.githubusercontent.com/Hermod-Engine/dsh-hermod-mimir/main/docs/diagrams/knowledge-flywheel.zh.svg)

*B → P 晋升使用确定性阈值；P → A 需要人工审核；只有 S/A 进入推荐。*

- **服务**：`ctx.provide('hermodKnowledge', MimirService)`，Heimdall 通过 `ctx.get('hermodKnowledge')` 按需调用。
- **S/A 知识**：`knowledge/seed.json`，字段包含 `tier`（仅 `S` / `A`）、`stage`、`field`、`optionId`、`confidence`、`basis`；冷启动种子共 11 条（S 2 / A 9），覆盖 proposal/sourcing/electrical/mechanical/cross_domain/debug 的缺字段决策。
- **B 级留痕**：读取 Kvasir 的 JSONL，只做检索、晋升候选扫描与展示。
- **晋升存储**：`$DSH_HOME/mimir-promotions.json`（无 `DSH_HOME` 时 `.hermod/mimir-promotions.json`），原子写入（tmp + rename）。
- **候选池**：`knowledge/candidates.json` 为 LCSC 优先的本地缓存（`source: lcsc`），带 `selectionTypes`、属性、端口、报价与证据（URL/抓取时间/license）。`searchCandidates(query, contractBom)` 按选型类型（支持多级前缀匹配）、文本与 MPN 过滤；契约 BOM 行以 `source: contract-bom` 优先合并且按 MPN+厂商去重。Mimir 只提出候选与替代建议，不覆盖锁定 BOM。
- **供应商报价**：`quoteComponent({mpn,manufacturer,quantity,scenario?})` 返回 `{supplier,scenario,quotes[],retrievedAt,libraryVersion}`。`src/suppliers.ts` 的 `SimulatedSupplier` 以 MPN+厂商哈希生成确定性价格、库存、MOQ 与交期；场景 `normal`/`shortage`/`price-spike`/`long-lead`/`no-offer` 分别覆盖正常、缺货（库存减半、交期 45+ 天、价格 ×1.2）、涨价（×3）、长交期（90+ 天）与无报价。适配器只接收结构化入参，不读画布、不访问网络；真实 LCSC 适配器将实现同一接口。
- **冷启动覆盖**：当前 22 个候选覆盖 Heimdall 全部 20 个内置选型类型（含机械件与固件模板）；新增候选以 `source: manual` + 明确 `evidence.note` 标注「内测种子数据，未同步实时库存」，不伪造供应商报价。
- **无跨仓库源码依赖**：推荐请求/结果是纯 JSON，Heimdall 只认结构，不 import Mimir 类型。

## 知识飞轮

```text
Kvasir B 级留痕
   │  deriveTarget：错误码 → stage.field（确定性映射）
   │  阈值：occurrences >= minOccurrences 且 distinctDays >= minDistinctDays
   │  证据强度：low / medium / high（见下表）
   ▼
P 级（已晋升，待人工审核；不可推荐）
   │  mimir_review_promotion(decision = approve | reject)
   ▼
A 级（可推荐）  /  Rejected（永久不可推荐）
```

### 确定性映射

B 级记录必须能落到明确的 `stage.field` 才会成为候选；映射不出目标的组会被跳过并给出原因，不做猜测。

| 错误码 | stage.field |
|---|---|
| `KICAD_MISSING`, `KICAD_EXPORT_FAILED`, `ERC_ERROR`, `ERC_FAILED`, `DRC_ERROR`, `DRC_FAILED`, `DRC_UNCONNECTED`, `DRC_SCHEMATIC_PARITY` | `electrical.netlist` |
| `STRESS_LIMIT_EXCEEDED`, `DEFLECTION_LIMIT_EXCEEDED` | `mechanical.enclosure` |
| `THERMAL_LIMIT_EXCEEDED` | `cross_domain.interfaces` |
| `CADQUERY_MISSING` | `mechanical.enclosure` |
| `MISSING_REF`, `DUPLICATE_REF`, `MISSING_MPN`, `INVALID_QUANTITY` | `sourcing.components` |
| `OUT_OF_ENCLOSURE`, `ENCLOSURE_OVERLAP`, `COMPONENT_OVERLAP`, `CLEARANCE_VIOLATION`, `INVALID_GEOMETRY` | `mechanical.enclosure` |
| 画布 `unresolved:<field>` 证据 | `refs.stage` + 该字段 |

### 证据强度（confidence）

阈值随配置缩放，规则完全确定、可解释：

| 等级 | 条件 |
|---|---|
| `high` | `occurrences >= minOccurrences × 3` 且 `distinctDays >= max(3, minDistinctDays)` |
| `medium` | `occurrences >= minOccurrences × 2` 或 `distinctDays >= max(3, minDistinctDays)` |
| `low` | 仅满足最低晋升阈值 |

候选的 `basis` 会写入命中的规则与去重后的来源工具数，便于人工审核时判断证据质量。

### 晋升条目结构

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

`id` 由 `key` 的 SHA-1 派生，同一目标+错误码只会有一条晋升记录；重复执行晋升是幂等的。

## 候选器件池

```ts
searchCandidates(
  { selectionType?: string; text?: string; mpn?: string; limit?: number },
  contractBom?: ContractBomRow[],
): { candidates, count, contractBomRows, libraryVersion }
```

- **来源优先级**：契约 BOM（锁定）> LCSC 缓存 > 其他来源；同一 `MPN + manufacturer` 只保留一条。
- **多级选型类型**：`sense.temperature` 与 `sense.temperature.i2c` 互为兼容（点分段前缀），支持用户后续细分类别。
- **合规边界**：候选池只存结构化字段与来源引用，不保存整页论坛文本；论坛来源固定为 B/P 级，必须人工审核后才能进入 A。当前为本地缓存，实时立创同步需配置官方 API 凭证（P2-D）。
- **输出**：候选带 `tier`/`confidence`/`source`/`offers`/`evidence`，画布只负责展示与绑定，不改变推荐门禁。

## 工具

| 工具 | 作用 |
|---|---|
| `mimir_recommend_decision` | 按 stage + field + 候选选项返回 S/A 推荐（`found=false` 表示无匹配） |
| `mimir_search_traces` | 只读检索 Kvasir B 级留痕；支持 `text` / `stage` / `field` / `code` / `executor` / `tool`，结果 `promotionRequired=true` |
| `mimir_knowledge_stats` | 统计策展 S/A、晋升 P/A/Rejected、可读 B 级留痕数量 |
| `mimir_recommendation_stats` | 只读计算知识飞轮度量：推荐采纳/偏离、按分档与目标统计、时效（stale）与分歧（divergent）目标 |
| `mimir_promotion_candidates` | 扫描 B 级留痕，返回晋升候选与被跳过组（只读） |
| `mimir_promote_candidates` | 将候选写入晋升存储，tier = `P` |
| `mimir_list_promotions` | 按 tier 列出晋升条目 |
| `mimir_review_promotion` | 人工审核 P：`approve` → `A`，`reject` → `Rejected` |

`mimir_promotion_candidates` / `mimir_promote_candidates` 支持临时覆盖 `minOccurrences`、`minDistinctDays`。

## 推荐规则

1. 只匹配 `stage + field`（`stage: "*"` 可作通配）；
2. 候选池 = 策展 `S`/`A` 条目 + 晋升存储中 tier 为 `A` 的条目；`P` 与 `Rejected` 永不参与；
3. `optionId` 必须出现在决策节点提供的选项中；
4. 排序：`S` 优先于 `A`，再按 `confidence`（high → medium → low），最后按 id；
5. 返回 `recommendedOptionId`、`confidence`、`tier`、`basis`、`libraryVersion`。

`libraryVersion` 形如 `mimir-seed@0.2.0+A-promotions:1`，可直接追溯推荐是否受晋升知识影响。

Heimdall 在生成决策节点后调用该服务，把结果写入：

```ts
interface DecisionNode {
  recommendedOptionId?: string
  recommendationBasis?: string[]
  recommendationTier?: 'S' | 'A'
}
```

Mimir 未挂载或调用失败时，门禁照常工作，不产生推荐。

## 结构化检索

`mimir_search_traces` 的过滤条件全部 AND：

| 参数 | 语义 |
|---|---|
| `text` | 在 symptom / rootCause / countermeasure / evidence 中做大小写不敏感子串匹配 |
| `stage` / `field` / `code` | 按 `deriveTarget` 的确定性映射匹配；无目标的留痕不会命中 |
| `executor` / `tool` | 精确匹配 `refs.executor` / `refs.tool` |

命中记录会附带 `target: { stage, field, code }`，与晋升扫描共用同一套映射，避免“检索看到的分类”和“晋升使用的分类”不一致。`scanned` 始终是实际扫描的 JSONL 行数，便于发现损坏行。

画布留痕的目标推导：带 `refs.action` 的记录优先使用 `refs.field`，否则回退到 `unresolved:<field>` 证据；因此 Kvasir 的 `decision-resolved` 记录会映射为 `CANVAS_DECISION_RESOLVED`（`refs.action` 中的连字符归一为下划线），可按 `stage` / `field` 精确检索并参与晋升扫描。调试留痕同理：`debug-confirmed` 记录带 `refs.field=debug.confirmed`，映射为 `CANVAS_DEBUG_CONFIRMED`（`stage=debug`），可用 `field=debug.confirmed` 精确检索。

## 知识飞轮度量

`mimir_recommendation_stats`（版本 `hermod-recommendation-stats@0.1.0`）只统计**同时记录了推荐与实际选择**的 `decision-resolved` 留痕：

- Kvasir 在决策节点带推荐时写入 `refs.recommendedOptionId` 与 `refs.recommendationTier`；`refs.optionId` 是工程师实际选择。
- 输出 `totals{recommended, adopted, deviated, adoptionRate, deviationRate}`、`byTier[]`、`targets[]`（按 `stage/field/code` 聚合，含 `chosenOptions`、`divergent`、`firstSeenAt/lastSeenAt`、`ageDays`、`stale`）、最近 `deviations[]` 与 `staleTargets` / `divergentTargets` 计数。
- `staleDays` 默认 30；测试可注入 `now`，生产使用当前时间。度量纯读取 trace 文件，不写晋升库、不改变推荐权重。
- `divergent` 表示同一目标出现过多种选择，`stale` 表示距最后一次出现已超过阈值；二者只作为人工复核线索，不会自动改写 S/A 知识。

## 服务契约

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

## 配置

| 字段 | 默认值 | 说明 |
|---|---|---|
| `knowledgePath` | 包内 `knowledge/seed.json` | 策展 S/A 知识文件 |
| `tracePaths` | `$DSH_HOME/kvasir-traces.jsonl`（无则 `.hermod/kvasir-traces.jsonl`） | 只读检索的 Kvasir 文件 |
| `maxTraceRecords` | `200` | 单次检索上限 |
| `promotionPath` | `$DSH_HOME/mimir-promotions.json`（无则 `.hermod/mimir-promotions.json`） | 晋升存储文件 |
| `minOccurrences` | `3` | 晋升所需最少 B 级出现次数 |
| `minDistinctDays` | `1` | 晋升所需最少跨天数 |

## 开发

```sh
cd dsh-hermod-mimir
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

测试覆盖：S/A 推荐、选项不匹配、未知字段、B 级全文/结构化检索（stage/field/code/executor/tool 及 AND 组合）、`promotionRequired`、统计、非法知识文件、只读工具的 DSH 执行链路，3 次重复失败 → 候选 → P（不可推荐）→ 幂等 → 批准 A（可推荐）→ 拒绝 Rejected、阈值不足与无目标组跳过、low/medium/high 证据强度分档，四个晋升工具的 DSH 执行链路，以及模拟报价的确定性、五种场景、价格场景可比与非法入参拒绝（19 个测试）。

## 本地挂载到 DSH

```yaml
- insert:
    - id: hermod-mimir
      name: '/absolute/path/to/dsh-hermod-mimir/lib/index.js'
      config:
        tracePaths:
          - '/tmp/dsh-test/kvasir-traces.jsonl'
        promotionPath: '/tmp/dsh-test/mimir-promotions.json'
```

## 已验证的跨插件链路

真实 DSH 进程（`dsh@0.2.2-rc.5`）中：

- M4-A：Heimdall 阻断 `sourcing` → Mimir 为 `powerBudget` 返回 `manual_supply`（tier A）；Kvasir 写入 6 条 B 级留痕 → Mimir 检索到 `KICAD_MISSING` 并标记 `promotionRequired=true`。
- M4-B1：空知识库 + 3 条跨天 `KICAD_MISSING` 留痕 → `mimir_promotion_candidates` 返回 `electrical.netlist:KICAD_MISSING`（3 次 / 3 天）→ 晋升为 P 后推荐仍 `found=false` → 人工批准为 A → 推荐 `found=true`、tier A、`libraryVersion=b1-e2e@0.1.0+A-promotions:1` → Heimdall 的 `electrical` 决策节点自动带上同一推荐；晋升文件落盘符合 `mimir-promotions@1`。
- M5-A：同一条留痕分别按 `code=KICAD_MISSING`、`stage=electrical`、`field=netlist`、`tool=thor_export_step` 精确命中，`executor=magni` 与冲突组合返回 0；命中记录附带一致的 `target`，晋升候选 `confidence=medium` 且 `basis` 写明证据强度规则。
- M19-B1：真实 DSH 中画布绑定 ESP32-S3（数量 1000）后调用 `canvas.quotes.refresh`，`shortage` 返回库存 500、交期 45 天、单价 22.12，BOM 风险为 `INSUFFICIENT_STOCK` + `LONG_LEAD_TIME`；`normal` 返回库存 2484、交期 6 天，风险清空；`price-spike` 单价 55.29（3×）；`no-offer` 返回空报价并触发 `NO_OFFER`。

## 后续

- 晋升候选加入工具链成功/失败组合的交叉证据（当前只按失败留痕统计）；
- 将 S/A 知识与晋升记录迁移到可版本化的知识包；
- 立创 Open API 适配器：凭证仅从环境变量读取，服务端调用、缓存与脱敏，接口与模拟器一致；
- 真实 KiCad/CadQuery 工具链接入后，用真实错误码扩充映射表。
