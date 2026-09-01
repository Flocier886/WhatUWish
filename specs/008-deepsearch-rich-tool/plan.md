# 实施计划：DeepSearch Rich Tool 稳定性交付

**分支**: `008-deepsearch-rich-tool` | **日期**: 2026-07-31 | **规格**: [spec.md](spec.md)

## 摘要

本次修正 DeepSearch 的完整交付边界，而不是继续针对单次运行报错打补丁。Python 在单次工具调用内完成计划恢复、检索、严格证据校验、覆盖审查和正式证据包交付；Java 专属 Rich Tool 对接层只消费版本化终态语义、记录既有工具调用事实，并阻止同一 Run 中已终结范围的无意义重复调用。

本期不新增 Rich Tool Progress Ledger、Replay projector、前端运行视图或逐 token SSE。最终结果和 artifact 只保留后续展示可安全消费的限长摘要、交付模式和阶段摘要。

## 技术上下文

**运行时**: Java 21 / Spring Boot 多模块工程；Python 3.11+ 工具服务。

**既有基础**: Python 的 Pydantic、httpx、搜索 Provider、受控网页抓取、artifact storage 和阶段模型调用器；Java 的 `DeepSearchTool`、SSE stream client、`ToolExecutionResult`、工具调用 ledger 和 artifact collector。

**持久化边界**: Python 仅写入本地 artifact storage 并返回描述；Java 继续写既有工具调用与 artifact 事实。不得新增 DeepSearch 专表，不得把 Python prompt、模型原文、网页正文、token 明细或密钥写入 Java ledger。

**质量目标**: 可恢复的 Planner、Writer 和结构化输出问题不能再直接转为 Java ReAct 的待办。任何有已验证证据的终态运行都必须产出正式可引用的 Research Evidence Package。

## 宪章检查

| 原则 | 设计落实 | 结论 |
|---|---|---|
| Structured Fact First | 为结果明确交付处置、范围指纹、交付模式与安全 artifact 摘要。 | 通过 |
| Clear Layer Boundaries | Python 拥有研究恢复和交付；Java 拥有运行接入、ledger 调用和同 Run 语义防重。 | 通过 |
| Protocol Before Convenience | 先扩展 Python/Java 最终结果契约，再改变 observation 和调用行为。 | 通过 |
| Ledger and Memory Are First-Class | 不用内存缓存冒充历史事实；同 Run 防重只读取既有调用上下文/ledger 可见事实。 | 通过 |
| Controlled Evolution | 删除“写作未完成即半成品”的旧路径，用有界交付策略整体替换。 | 通过 |

## 关键设计

### 1. Python 的恢复与正式交付

`EvidenceCollectionService` 负责把任何 Planner 业务校验失败归一化为一个可诊断的计划无效状态。`PlannerNode`/证据服务依次执行：

1. 正常模型计划；
2. 一次受控语义修复，携带安全的失败类别和缺失范围；
3. 确定性保守计划编译。

第三步只从主题、研究问题、域偏好和可用预算产生查询入口，不伪造来源或结论。问题数超过搜索预算时必须有明确的语义合并规则，确保每个问题仍关联至少一个查询。

Writer 使用独立交付策略：较长但有上限的超时、有限重试、缩小的第二次输入和确定性 evidence-only report。后者是正式的 `evidence_only` 交付模式，必须包含来源 URL、sourceId、claim、quote、问题映射、覆盖和限制，不能称为“尚未完成”。

### 2. Python -> Java 终态契约

最终结果增加：

- `deliveryDisposition`: `terminal_completed`、`terminal_partial`、`caller_action_required` 或 `failed_unrecoverable`；
- `researchScopeFingerprint`: 对规范化 topic、questions、queries、preferredDomains、语言和研究深度计算的非敏感范围标识；
- `deliveryMode`: `model_synthesized`、`reduced_input_synthesized`、`evidence_only` 或 `insufficient_evidence`；
- 限长 `presentationSummary` 与 `stageSummaries`，仅供未来展示和回放适配使用。

内部修复、计划兜底和 Writer 降级都必须返回 `terminal_completed` 或 `terminal_partial`，而非 `caller_action_required`。

### 3. Java 专属 Rich Tool 的职责

`DeepSearchTool` 继续是专属 Java 对接点，不污染普通 Python Tool Adapter。它：

1. 创建并结束既有 Tool Invocation ledger；
2. 解析 Python SSE 和最终结果；
3. 按 `deliveryDisposition` 生成面向 ReAct 的 observation；
4. 在同一 Run 中判断同范围是否已有终态 DeepSearch，并短路重复请求或返回已有终态摘要；
5. 将安全结果与 artifact 引用交给既有事实链路。

终态部分成功的 observation 必须明确“当前范围已终结且已产出可引用证据包”，不再诱导重调。只有输入冲突、认证/配置、外部服务不可用等必须由调用方改变前提的情况，才要求主 Agent 采取行动。

### 4. 非目标

- 不实现 Rich Tool Progress Ledger、Replay projector、Runtime Event 发布、前端卡片或切换窗口后的 Live 恢复；
- 不实现 Writer 的逐 token 对前端流式输出；本期只确保 Writer 不被普通节点的 30 秒时限错误截断；
- 不实现跨 Run/跨会话研究记忆或全局结果缓存；
- 不放宽 quote、来源或证据验证规则来换取表面成功率。

## 代码结构

```text
ai-agent-station-study-tools-python/
|- app/research/
|  |- evidence_collection.py       # 计划校验、修复与确定性兜底
|  |- llm_client.py                # 支持受控的阶段执行策略
|  |- settings.py                  # 通用及 Writer 独立配置
|  `- stages.py                    # 不同阶段的受控执行参数
|- app/deepsearch/
|  |- models.py                    # 终态处置、范围指纹、交付模式
|  |- service.py                   # 工作流终态收敛与 artifact 交付
|  `- nodes/writer.py              # Writer 多次交付与确定性降级
`- app/tests/                      # Planner、Writer 和协议回归测试

ai-agent-station-study-domain/
`- .../tool/rich/deepsearch/
   |- DeepSearchFinalResult.java   # Python 终态契约读取模型
   |- DeepSearchTool.java          # Rich Tool ledger、语义 observation、防重
   `- ...                          # 保持现有 stream/请求职责清晰
```

## 验证策略

Python 回归覆盖：Planner 各类业务无效、确定性兜底、Writer 首次失败后二次成功、所有 Writer 尝试失败时的正式 evidence-only artifact、终态字段序列化和安全字段约束。

Java 回归覆盖：四种处置语义的解析与 observation、terminal partial 不诱导重调、caller action 的真实建议、同 Run 相同范围防重。随后执行 Python 完整 pytest、Java 定向测试/编译、`git diff --check`；真实 Provider 的结果另列为手工验收，不用未配置的外部依赖伪造通过。

## 增量设计：模式封装与完成语义

Rich API 的公开请求只描述业务范围和 `researchDepth`。三个模式的轮次、搜索、候选数和抓取预算由 Python 统一定义：quick = 1/3/5/3、standard = 2/6/6/5、deep = 3/10/8/8。模式不因问题数扩大；Planner 超出模式预算时，Python 将查询合并为不超过预算的分组，保证每个问题仍绑定至少一个查询入口。

工作流成功与证据完整度不再共用 `status`。只要证据包 artifact 已成功保存，结果即为 `completed` / `terminal_completed`；`researchOutcome` 单独表达 `evidence_sufficient` / `evidence_limited` / `evidence_insufficient`。Java 只根据交付终态决定是否推进，将证据结果、限制和 artifact 写入 observation，而不会因为有限证据重调同一研究范围。

当且仅当无法交付 artifact 时才返回 `failed`。Python 将 Provider 配置、认证、配额、短暂网络故障分类为有限的 `callerAction`；Java 用此构造具体、不诱导立即原参重试的 observation。
