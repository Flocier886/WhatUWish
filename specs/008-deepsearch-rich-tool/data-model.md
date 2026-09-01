# 数据模型：DeepSearch Rich Tool

## DeepSearchRequest

| 字段 | 含义 | 校验 |
|---|---|---|
| `topic` | 用户希望研究的主题 | 非空、限长 |
| `questions` | 可选的明确研究问题 | 未提供时由规划节点生成研究问题 |
| `language` | 研究结论输出语言策略 | 使用受支持语言标签或自动策略 |
| `researchDepth` | `quick`、`standard` 或 `deep` | 决定默认迭代与预算策略，不绕过硬上限 |
| `preferredDomains` | 优先来源域名 | 仅作为来源策略，不构成真实性保证 |

对外请求不包含 `queries`、`maxSearches`、`maxResultsPerSearch`、`maxFetches` 或 `maxIterations`。这些只能作为 Python 研究内核的内部测试/基础设施模型，不是 Rich Tool 公开协议。

### ResearchDepthPolicy

| `researchDepth` | 轮次 | 搜索查询 | 每查询候选 | 正文抓取 |
|---|---:|---:|---:|---:|
| `quick` | 1 | 3 | 5 | 3 |
| `standard` | 2 | 6 | 6 | 5 |
| `deep` | 3 | 10 | 8 | 8 |

## DeepSearchRunState

仅在一次 Python 工具调用内存在，不进入 Java memory 或专属数据库。

| 字段 | 含义 |
|---|---|
| `brief` | 研究目标、问题、语言、来源偏好和预算边界 |
| `plan` | 当前研究问题与来源策略 |
| `iterationNumber` | 已执行的研究轮数 |
| `attemptedQueries` | 原始查询和规范化指纹，阻止重复搜索 |
| `sources` | 候选、已选、抓取成功、失败或未选来源 |
| `fetchedSources` | 已安全抓取的受控正文摘要输入 |
| `verifiedEvidence` | 已通过 quote/source/dimension 校验的证据 |
| `coverage` | 每个问题的覆盖、冲突、时效和缺口 |
| `unresolvedGaps` | 下一轮必须解决的具体缺口 |
| `conflicts` | 相互矛盾且未消解的证据描述 |
| `budget` | 搜索、抓取、模型调用和迭代剩余配额 |
| `stopReason` | 充分、预算、无可用来源、不可恢复错误或迭代上限 |
| `scopeFingerprint` | 由标准化研究范围计算的非敏感标识，仅用于同 Run 语义防重 |

## DeepSearchReport

| 字段 | 含义 |
|---|---|
| `answer` | 用户可读的研究型 Markdown 结论 |
| `executiveSummary` | 面向主 Agent 与前端摘要的短结论 |
| `citations` | 结论可引用的受控来源条目 |
| `limitations` | 证据不足、冲突、时效和预算限制 |
| `coverage` | 逐问题覆盖状态 |
| `deliveryMode` | `model_synthesized`、`reduced_input_synthesized`、`evidence_only` 或 `insufficient_evidence` |

## DeepSearchArtifact

复用现有 artifact runtime 的元数据，不增建专属表。

| 字段 | 含义 |
|---|---|
| `artifactType` | `deep_search_report` |
| `content` | 研究任务、结论、引用、来源摘要、覆盖与限制构成的 Markdown |
| `summary` | 可安全展示的结论摘要 |
| `metadata` | schema 版本、迭代数、来源数、证据数和完成状态 |
| `deliveryMode` | 安全的交付模式，供后续展示使用 |

## DeepSearchDeliveryDisposition

| 值 | 含义 | Java 主 Agent 的行为 |
|---|---|---|
| `terminal_completed` | 当前范围已完整终结 | 使用摘要或 artifact 收尾，不重调相同范围 |
| `terminal_partial` | 当前范围已带限制终结 | 使用已有证据包并说明限制，不重调相同范围 |
| `caller_action_required` | 只有改变输入、权限、认证或外部前提才可继续 | 明确提示真实可行动项 |
| `failed_unrecoverable` | 传输、服务或存储等不可恢复失败 | 选择其他能力或告知用户 |

## ResearchOutcome 与 CallerAction

| 字段 | 值 | 含义 |
|---|---|---|
| `researchOutcome` | `evidence_sufficient` | 已核验证据足以支撑当前研究范围。 |
| `researchOutcome` | `evidence_limited` | 有可用证据，但需随结论传递覆盖或外部限制。 |
| `researchOutcome` | `evidence_insufficient` | 无可核验证据，仍交付证据不足 artifact 与具体限制。 |
| `callerAction` | `none` | 正常可推进交付，不得重调同范围。 |
| `callerAction` | `check_configuration` / `refresh_or_replace_credentials` / `wait_for_provider_quota` | 不可交付时需要调用方处理的外部前提。 |
| `callerAction` | `retry_later` / `use_other_capability` | 短暂外部故障或无可用依赖时的明确推进建议。 |

## 状态转换

```text
initialized
  -> planning
  -> researching(iteration N)
       -> searching
       -> selecting_sources
       -> grounding_evidence
       -> reviewing_coverage
  -> researching(iteration N+1) | synthesizing
  -> completed | partial | failed
```

只有 coverage review 判定“存在具体缺口、仍有预算、下一查询不重复”时，才从 `reviewing_coverage` 回到下一轮 `researching`。
