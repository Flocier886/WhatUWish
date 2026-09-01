## Why

当前工具结果的同一份数据会同时进入 `outputText`、`outputData`、`structuredOutput`、`rawPayload`、`response_payload_json` 与 `ext_json`。这使调用账本难以阅读，也让长网页和 artifact 正文有机会作为默认工具结果重复持久化、流入 ReAct 上下文或被未来展示链路误消费。

项目已经完成工具自带 `llmObservation` 与 artifact 语义收紧，但实际实现尚未将这些边界贯彻到长内容工具和通用 ledger payload。应在 Rich Tool Progress / Artifact 运行事实阶段前完成收口，以 master 的“完整内容为 artifact、Agent 只见受控 observation”为最低基线，避免后续阶段建立在不可信的数据边界上。

## What Changes

- **BREAKING** 收紧新写入的 `tool_invocation_ledger` 请求/响应 payload：移除同一结果在 `outputData`、`structuredOutput`、`rawPayload` 和 `ext_json` 中的默认重复副本，建立单一、版本化、受控的调用结果快照。
- **BREAKING** 禁止完整网页正文和完整 artifact 正文进入普通工具的结构化结果、通用响应 payload、默认 Runtime Event 或默认 Replay 数据。
- 让 `web_fetch` 将经安全校验和正文提取后的内容写为真实 artifact，并仅向 Agent 返回标题、URL、受控摘要、长度/截断信息与 artifact 引用。
- 将 `artifact_read` 改为受控预览和分段读取；返回可继续读取的 offset 信息，不再在 `structuredOutput` 中携带完整正文。
- 为普通长内容工具和 DeepSearch 终态 observation 建立明确的服务端预算与回归测试，确保 ReAct 始终获得可行动、限长、可辨识的 observation。
- 删除被新 canonical payload 替代的旧兼容写入路径；历史 ledger 数据只读兼容，不进行批量迁移或继续维护旧写入形态。

## Capabilities

### New Capabilities

- `tool-result-content-boundaries`: 定义工具调用请求、终态结果、LLM observation、诊断字段和 artifact 引用的单一职责、持久化边界及兼容读取规则。
- `artifact-content-access`: 定义长文本内容成为 artifact、受控预览与按 offset 分段读取的运行时能力。

### Modified Capabilities

- 无。当前 `openspec/specs/` 没有已同步的主规格；本次以新增规格建立后续实现和验收契约。

## Impact

- Java：`LedgerRecordingService`、`ToolExecutionResult` 的 ledger 投影、普通 Tool Runner / Python Adapter 的结果映射，以及相关 ledger 测试。
- Python：`web_fetch`、`artifact_read`、artifact storage/descriptor 与工具响应测试。
- DeepSearch：保留现有 Java 专属工具、终态 artifact 和受控 summary，只收紧 observation 预算与通用 payload 投影，不新增 Progress、Replay、前端或专属数据库表。
- 数据库：允许移除不再有职责的冗余字段写入或收紧 JSON 字段内容；若审计确认现有列无法表达单一职责，可执行聚焦的 schema migration。历史数据不回填。
