# dsh-hermod-mimir

Hermod 知识库与分档服务。负责 S/A/P/B 分档、检索、推荐权重计算与晋升门禁。

## 分档语义

| 档位 | 含义 | 用途 |
|---|---|---|
| S | 经过多次验证的权威知识 | 可直接作为决策节点推荐 |
| A | 已验证的可靠知识 | 可作为推荐候选，需标注来源 |
| P | 待验证的候选知识 | 只作为提示，不参与推荐 |
| B | 事件留痕与蒸馏原料 | 由 Kvasir 写入，等待晋升评审 |

## 与 CCS 的集成

Heimdall 生成决策节点时，Mimir 负责：

1. 为节点提供 2-4 个候选选项；
2. 基于 S/A 级历史知识标记 `recommendedOptionId`；
3. 返回推荐依据，写入决策节点证据摘要。

第一阶段只做**检索 + 推荐标记**，不实现复杂晋升算法。

## 数据来源

- Kvasir 写入的 B 级“症状 → 根因 → 对策”三元组；
- 工程师对决策节点的最终选择与覆盖文本；
- 执行器（Thor/Magni）的结构化失败证据。

## 当前状态

未开始。Heimdall 已在 Milestone 3 稳定导出 `DecisionNode`、`DecisionOption`、`DecisionResolution` 与风险热点类型；Kvasir 已开始写入 B 级 JSONL 留痕。Mimir 可以直接消费：

- `dsh-hermod-heimdall` 的决策节点/解答类型（通过包依赖引用，不复制源码）；
- Kvasir 的 `KvasirRecord` JSONL（`symptom` / `rootCause` / `countermeasure` / `refs`）。

下一阶段应先做只读检索与推荐标记，再考虑晋升门禁。
