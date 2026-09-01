## Context

项目已有 `ToolResultPayload -> ToolExecutionResult -> LedgerRecordingService` 主链路，且已经明确：`llmObservation` 用于 ReAct 决策、`structuredOutput` 用于程序/ledger 事实、artifact 用于可复用可寻址内容。实际写入仍保留早期 demo 形态：同一结果被复制到多个 payload 字段和 `ext_json`，Python 普通工具还会将长正文置入 `structured`。这使边界在数据库中不可读，并扩大了长内容意外进入通用调用记录、Runtime Event 或后续展示投影的风险。

master 提供了可借鉴的最低边界：网页抓取的完整内容登记为文件 artifact，主 Agent 获得标题、URL 和短摘要；DeepSearch 构造与完整阶段结果不同的紧凑 observation。master 的文件读取仍是最多 5,000 字的粗粒度截断，因此本次不复制其缺陷，而是在不引入全文检索/RAG 的前提下补上 offset 分段读取。

## Goals / Non-Goals

**Goals:**

- 为新写入的 Tool Invocation 建立单一、版本化、可读的请求和终态结果快照。
- 保证 `llmObservation` 是唯一面向当前 ReAct 的受控文本，并为长内容工具提供明确的长度预算与继续读取路径。
- 让 `web_fetch` 按 artifact 准入规则保存抓取正文，默认只返回摘要和 artifact 引用。
- 让 `artifact_read` 仅产生受控预览和定位元数据，支持按 offset/limit 继续读取。
- 对 DeepSearch 保留既有 Rich Tool 分层，仅移除其在通用 payload 中的重复副本并验证 observation 预算。
- 删除已被 canonical payload 替代的重复写入/兼容逻辑；历史 v1 数据仅读兼容。

**Non-Goals:**

- 不实现 `tool_progress_ledger`、Python SSE 中间事实、Runtime Event、DeepSearch Replay 或前端卡片。
- 不创建 DeepSearch 专属终态表，不迁移或批量清洗历史 ledger 行。
- 不实现 Artifact HTTP Preview/Download API、全文搜索、分段标题识别、RAG 或全局 memory compaction。
- 不改变 Python DeepSearch 的研究、证据、覆盖率和 artifact 物理发布职责。

## Decisions

### 1. Tool Invocation 使用 v2 canonical payload，而非保留双轨字段

新写入的 `request_payload_json` 只保存工具身份、受控 arguments、受控 metadata 与调用关联信息。新写入的 `response_payload_json` 只保存状态/错误/耗时、`llmObservation`、单一 `result`、`artifactRefs` 和必要 attributes。`result` 是唯一的受控结构化终态结果。

`outputText`、`outputData`、`structuredOutput`、`rawPayload` 不再作为并列的 response payload 字段写入；`ext_json` 不再复制 arguments、toolResult、llmObservation、structuredOutput、ledgerFacts 或 artifactRefs。诊断需要通过限长、白名单字段表达，不能以保存原始上游响应为默认实现。

选择 v2 而不是保留 v1/v2 双写，是因为双写会持续制造不一致来源并违背本变更的减法目标。历史 v1 行由读取/诊断代码按旧形态理解，新行一律使用 v2。

### 2. `llmObservation` 与持久化 `result` 分离，但从同一工具语义产生

`llmObservation` 是模型可见的、限长且可行动的文本；它不得从完整 `structuredOutput` 自动拼接。`result` 是供 ledger、调试和后续 projector 使用的受控结构，不能携带正文主体。

每个长内容工具负责自己的 observation 文案和预算。Runner 只负责运行时异常兜底，不能重新解释工具结果。这样保留已完成的 tool-owned observation 设计，而不是重新引入全局 summary 规则。

### 3. `web_fetch` 的正文以真实 artifact 交付

`web_fetch` 在完成 URL 安全校验、响应字节限制和正文提取后，将可保存的提取内容写入受控 artifact storage，并通过已有 Python Tool 响应的 artifact descriptor 声明它。Java 保持现有 `ArtifactRuntimeCollector` / artifact 准入链路登记该产物。

其 Tool Result 只包含标题、最终 URL、受控摘要、原始/保存长度、截断状态和 artifact 引用。网页正文不得出现在 `output`、`structured`、ledger payload 或默认事件中。若内容因为安全上限被截断，artifact metadata 必须表示保存不完整；不得声称为完整页面。

选择复用现有 artifact storage 和 descriptor，而不是让 `web_fetch` 直接写 Java ledger，保持 Python 工具不依赖 Java persistence 的边界。

### 4. `artifact_read` 使用定位预览协议

`artifact_read` 接受 `artifactId` 或 `storageKey`，可选 `offset` 和 `limit`。服务端验证非负 offset、正 limit 和硬上限；返回内容预览只进入 `output` / `llmObservation`，结构化结果只携带 artifact 身份、内容总长度、读取区间、`hasMore` 和 `nextOffset`。

默认 preview 长度和最大单次读取长度由统一配置决定，最大值不高于 master 文件读取的 5,000 字符能力。该协议既限制一次上下文注入，又避免“截断后不能再读”的信息丢失。此次不增加全文搜索或章节选择。

### 5. DeepSearch 不建专属表，只进行预算和投影收口

DeepSearch 已使用 `DeepSearchFinalResult.toControlledSummary()`、artifact refs 和专属 `llmObservation`。本次保留这条分层，只通过 v2 payload 防止同一 controlled summary 被 `outputData`、`structuredOutput` 和 `rawPayload` 重复写入。

为 DeepSearch observation 增加总预算断言；完整报告、证据正文、原始 SSE、Prompt、token 明细和内部路径不得进入它或通用 Tool Invocation。这比复制 master 的 `stagesJson` 更符合本项目“阶段事实后续独立持久化”的路线。

### 6. 数据库优先做内容收紧，不为 JSON 冗余仓促增列

当前表已有 `request_payload_json`、`response_payload_json`、`response_summary`、`artifact_ref` 和 `ext_json`。本变更首先通过 v2 JSON 语义和移除 ext 副本消除职责混乱，不新增“正文列”或“每工具列”。

实施审计若发现 `ext_json` 已无任何独立字段价值，则允许通过迁移删除该列及实体字段；若仍承载独立诊断属性，则保留该列但严格限制写入。是否删列以真实调用点审计和数据库迁移可回滚性为准，不能为了表面整洁破坏仍有效的追踪字段。

## Risks / Trade-offs

- [历史诊断脚本依赖 v1 字段] -> 新写入仅 v2，保留历史读取兼容，并在测试中固定 v1/v2 判别边界。
- [网页 artifact 写入失败导致工具无法交付完整内容] -> 工具返回明确失败/部分失败 observation，不将未登记正文伪装成已交付 artifact。
- [过短 observation 降低 ReAct 决策质量] -> 每个工具自有摘要和预算，测试验证标题、来源、限制、artifact 引用与下一步动作仍可见。
- [分段读取被重复调用导致上下文继续积累] -> 单次预算和 offset 保证每次可控；全局 memory compaction 保持后续独立事项，不在此变更假装解决。
- [移除 raw payload 降低排障细节] -> 保留状态、错误码、受控 result 和 allowlisted attributes；真正需要的原始大内容应成为受控 artifact，而非 ledger 默认字段。

## Migration Plan

1. 为 v2 payload 建立写入器和读取兼容测试，不修改历史行。
2. 收紧 Python `artifact_read` 和 `web_fetch` 的响应，补齐 artifact descriptor、定位元数据和工具测试。
3. 迁移 Java adapter/ledger 投影，删除重复字段及 `ext_json` 中已被替代的写入。
4. 运行 Java/Python 定向测试和一次真实 ReAct 验收，检查新行不含长正文和重复字段。
5. 若审计证明 `ext_json` 已无独立职责，再执行单独、可回滚的数据库迁移删除该列；否则保留列但只写 allowlisted 扩展属性。

回滚方式是恢复 application 版本；本变更不变更历史数据，因此不会产生不可逆的数据重写。

## Open Questions

- 需在实施审计中确认 `ext_json` 是否仍承载独立且有价值的属性；该结论决定是否提交删除列的数据库迁移。
- 需在现有配置中确认 artifact preview 的默认值和单次读取硬上限；规格约束行为，具体数值以既有配置和真实 ReAct 验收为准。
