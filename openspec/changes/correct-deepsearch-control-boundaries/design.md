## Context

DeepSearch 是独立 Python 研究 Agent，Java 的职责是发起 Rich Tool 调用并消费稳定 SSE/最终结果。真实验收发现 Java ReAct 的可选参数正在反向决定 Python 研究策略：它能将 `quick` 放宽至运行时上限，并传入单条 `queries` 使 Python Planner 跳过。与此同时，Python 将域名多样性作为硬拒绝，导致用户要求优先官方文档时，同一官方文档站点的互补页面被压缩。

## Goals / Non-Goals

**Goals:**

- 由 Python 按 `researchDepth` 计算默认产品预算，并保证请求参数只能收紧该预算。
- 让 Java ReAct 默认无法传入 `queries`，从而由 DeepSearch Planner 负责研究查询拆分。
- 保留来源多样性，但将其作为模型选源时的排序准则，不作为 Python 拒绝已验证互补页面的理由。
- 输出不含敏感内容的选源拒绝原因聚合日志，便于真实验收定位质量问题。

**Non-Goals:**

- 不删除 Python 独立 API 对显式 `queries` 的支持。
- 不改变 SSE、最终 `deep_search_result.v1`、artifact、Ledger、Replay 或前端协议。
- 不引入新的搜索 Provider、LLM 框架或数据库表。

## Decisions

### 1. 深度默认预算是产品上限，运行时硬上限只是安全护栏

有效预算对每个字段采用：`min(深度默认值, 运行时硬上限, 调用方值或深度默认值)`。因此调用方省略预算时使用深度默认值；调用方传入更小值时生效；传入更大值时不会放宽研究深度。`maxIterations` 也遵循相同规则。

不采用“Java Prompt 提醒模型不要填预算”的方案，因为真实验收已证明自然语言提醒不能构成权限边界。

### 2. Java Rich Tool Schema 只暴露研究意图，不暴露内部检索脚本

从 Java 配置中的 `deep_search_tool.params` 移除 `queries`。主 ReAct 仍可传 `topic`、`questions`、`researchDepth`、`preferredDomains` 与更严格的预算上限；Python 根据这些输入运行 Planner。Python API 模型仍保留 `queries`，供直接 API、测试或未来明确的高级工作流使用。

不在 Java 对收到的任意 JSON 做字符串过滤，也不修改通用 Python Tool Adapter；Schema 是该专属 Rich Tool 的适配边界。

### 3. 域名多样性为软策略，Python 只执行真正的安全和范围硬约束

选源 Prompt 明确优先互补页面与适度跨域。Python 仍拒绝候选外 sourceId、重复 sourceId、越界问题索引、不允许的证据类型、非偏好域和超过抓取预算的来源；但不再仅因来源与已选来源同域而拒绝。空选源后备策略采用两阶段排序：先选择不同域的高质量候选，再在预算剩余时选择同域的不同 URL，且始终遵守 `preferredDomains`。

这比每域仅一页更能适配官方 API 文档、标准文档与机构知识库等“单域多页面”事实来源。

### 4. 日志记录原因计数，不记录候选正文或模型决策文本

选源校验维护受控的拒绝原因计数：`outside_candidate`、`duplicate`、`invalid_question_scope`、`unsupported_evidence_type`、`not_preferred_domain`、`budget_exhausted`。正常完成时仅输出候选数、模型提议数、接受数和原因统计；不输出 Prompt、原始模型响应、网页正文、完整 URL 列表或密钥。

## Risks / Trade-offs

- [同域页面可能被过度选择] -> Prompt 强调页面互补性，Python 保留 URL 去重、预算、范围与证据验证。
- [Java 旧进程保留旧 Schema] -> 部署验收要求重启 Java 应用；Python 独立 API 仍可兼容旧请求中的 `queries`。
- [调用方期望用 `queries` 控制 Java 工具] -> 这是有意的默认能力收口；应改用 `questions` 描述研究关注点。
- [较小 quick 预算导致更多 partial_success] -> 这是深度语义的真实表达；需要更完整答案时选择 `standard` 或 `deep`，而非由主 Agent 静默放宽 quick。

## Migration Plan

1. 修改 Python 有效预算、选源硬约束和回退选择，先补离线测试。
2. 修改 Java dev/test 的 Rich Tool Schema 与合同测试，移除默认 `queries`。
3. 运行 Python 全量测试与 Java Rich Tool 定向测试。
4. 重启 Python 和 Java 服务后，用 Tavily 官方文档任务验证 Planner 实际运行、quick 预算未被放宽，以及选源日志包含原因统计。

## Open Questions

无。本次不实现面向前端的 Rich Tool 过程展示；该能力继续由后续 Progress Ledger 与 Replay 阶段完成。
