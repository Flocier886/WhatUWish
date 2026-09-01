## Why

`runtime_event_ledger` 已能实时、可恢复地保存 DeepSearch 阶段事实，但当前事件只含阶段文案和计数器。前端无法知道实际检索到、选中、抓取或核验了哪些公开来源，导致 Rich Tool 运行事实不具备应有的过程展示价值。

同时，本轮新增 Java 实现存在压缩成单行的代码，难以审阅、定位事务边界和维护。该问题必须作为交付质量要求整改，而不是留给后续重构。

## What Changes

- 将 DeepSearch 的来源候选、选源结果、抓取结果、受限证据和 artifact 引用定义为版本化、限量、可持久化的展示事实。
- 扩展 Python DeepSearch SSE，使其按阶段产生受控来源展示数据；不传输网页全文、完整报告、完整证据包、prompt、原始 HTTP 或模型响应。
- 将 Java `DeepSearchRuntimeFactService` 收敛为专属协议 mapper 与事务边界：映射强类型展示 payload，追加 `runtime_event_ledger`，提交后发布同一 payload；不以通用标量白名单丢弃数组事实。
- 保持 `runtime_event_ledger` 为过程权威事实、`deep_search_execution` 为当前/终态投影；不新增阶段专属业务表，不退回内存聚合后写 `stages_json` 的模式。
- 为 `TOOL_PROGRESS` 定义显式 `presentation.kind`、`presentation.schemaVersion`、`presentation.data` 契约，使实时 SSE 与后续历史读取消费同一事实。
- 格式化本阶段新增和修改的 Java 代码：移除压缩单行语句，按项目风格分行、缩进与组织复杂条件，保持行为不变。

## Capabilities

### New Capabilities
- `deepsearch-runtime-presentation`: DeepSearch 过程来源、抓取和证据的受控、版本化展示事实。
- `java-runtime-code-readability`: Runtime Rich Tool 代码的可审阅格式与复杂逻辑组织约束。

### Modified Capabilities
- 无既有主规格；本变更为当前 DeepSearch Runtime Progress 实现补充展示行为规格。

## Impact

- 影响 Python DeepSearch 事件模型、来源/抓取/证据阶段事件和相关测试。
- 影响 Java DeepSearch 专属 SSE mapper、运行事件 DTO、`runtime_event_ledger` 展示 payload 的持久化与提交后 SSE 发布。
- 影响后续 Runtime Event / Replay DTO 消费方，但本变更不直接实现 DeepSearch 专属前端页面、下载 API 或 artifact 正文预览。
- 不扩展 `tool_invocation_ledger`，不迁移或回填既有运行记录。
