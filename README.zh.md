<p align="center"><img src="https://raw.githubusercontent.com/Hermod-Engine/.github/main/docs/portal/assets/hermod.jpeg" alt="Hermod logo" width="96" height="96"></p>

# dsh-hermod-mimir —— Hermod 知识库

[English](README.md) · [中文](README.zh.md) · [Français](README.fr.md) · [文档门户](https://hermod-engine.github.io/.github/)

> 预发布：`dsh-hermod@0.1.0` 已作为 Hermod Bundle 的一部分发布到 npm。

Mimir 让 Hermod 的设计决策随时间更有依据，同时绝不让未验证数据进入推荐。它提供策展的器件候选池，用 S/A 级知识为决策卡推荐选项，检索本地留痕，管理人工审核的晋升流程，并模拟供应商报价。

## 它能为你做什么

- **提供器件候选。** 本地候选池含 22 个器件，覆盖全部 20 个内置选型类型（MCU、传感器、电源、接口、外壳、固件等），带属性、端口、封装与手工标记及种子说明。支持按类型（含多级前缀）、文本与 MPN 过滤，并优先合并契约 BOM 行。
- **只推荐可信选项。** 推荐只来自策展 S/A 条目与人工批准为 A 的 B 级晋升。每条推荐带分档、置信度、依据与下游执行器检查。P 级与原始 B 级留痕永不进入推荐。
- **确定性检索留痕。** `mimir_search_traces` 按 `stage`、`field`、`code`、`executor`、`tool` 做 AND 过滤，附带与晋升规则一致的晋升目标，并对 B 级结果标记 `promotionRequired`。
- **人工审核的晋升流程。** B → P 使用确定性阈值（`minOccurrences`、`minDistinctDays`）与证据强度（按出现次数与跨天跨度分 low/medium/high），规则写入 `basis`。P → A/Rejected 必须通过 `mimir_review_promotion` 人工审核。
- **度量推荐质量。** 采纳指标报告总体、分档（S/A）、按目标与按实际选择的采纳率，以及偏离决策、年龄与过期情况——全部只读且确定性。
- **模拟供应商报价。** 按 MPN/厂商哈希生成确定性价格、库存、MOQ 与交期，支持五种场景（`normal`、`shortage`、`price-spike`、`long-lead`、`no-offer`），后续可替换为真实供应商适配器。

## 架构一览

[![Mimir 知识飞轮](https://raw.githubusercontent.com/Hermod-Engine/dsh-hermod-mimir/main/docs/diagrams/knowledge-flywheel.zh.svg)](https://raw.githubusercontent.com/Hermod-Engine/dsh-hermod-mimir/main/docs/diagrams/knowledge-flywheel.zh.svg)

*策展候选、S/A 推荐、留痕检索、晋升门禁、采纳指标与模拟报价。*

## 通过画布使用

- 选型面板展示 Mimir 候选，决策卡显示推荐标记。
- 调试会话或决策之后，「知识飞轮」面板展示只读的采纳指标与偏离决策。
- BOM 面板显示模拟供应商报价并标注库存/交期风险。

## 工具

| 工具 | 用途 |
| --- | --- |
| `mimir_recommend_decision` | 从 S/A 知识为决策推荐选项 |
| `mimir_search_traces` | 对本地留痕做结构化 AND 检索并附带晋升目标 |
| `mimir_knowledge_stats` | 策展知识的分档与类型统计 |
| `mimir_recommendation_stats` | 只读的采纳/偏离指标与过期判断 |
| `mimir_promotion_candidates` | 列出达到晋升阈值的 B 级聚类 |
| `mimir_promote_candidates` | 把合格留痕从 B 晋升为待审 P |
| `mimir_list_promotions` | 列出待审/已审晋升 |
| `mimir_review_promotion` | 人工审核：批准为 A 或拒绝待审晋升 |

## 配置

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `knowledgePath` | 包内 `knowledge/seed.json` | 策展 S/A 知识文件 |
| `tracePaths` | `$DSH_HOME/kvasir-traces.jsonl`（回退 `.hermod/kvasir-traces.jsonl`） | 只读检索的 Kvasir 文件 |
| `maxTraceRecords` | `200` | 每次检索上限 |
| `promotionPath` | `$DSH_HOME/mimir-promotions.json`（回退 `.hermod/mimir-promotions.json`） | 晋升存储文件 |
| `minOccurrences` | `3` | 晋升所需最小出现次数 |
| `minDistinctDays` | `1` | 晋升所需最小跨天天数 |

## 边界

- 尚未接入实时分销商 API：候选池为本地种子数据，价格/库存/交期为确定性模拟。采购前请核实。
- 晋升采用规则 + 人工审核，不存在自动晋升为 A。
- 推荐规则可解释且确定性，不是学习排序模型。
- P 级条目永不用于推荐。

## 开发

```sh
cd dsh-hermod-mimir
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

另见[状态与边界](https://github.com/Hermod-Engine/.github/blob/main/docs/status.zh.md)与[文档门户](https://hermod-engine.github.io/.github/)。
