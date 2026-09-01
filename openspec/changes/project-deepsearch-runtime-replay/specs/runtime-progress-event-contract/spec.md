## ADDED Requirements

### Requirement: Rich Tool Progress 使用稳定的持久化事实身份
系统 SHALL 让每条已提交的 Rich Tool `runtime_event_ledger` 事实以其不可变 `runtime_event_id` 作为 `TOOL_PROGRESS` 的稳定身份。Live Runtime Event 顶层 `eventId`、`ToolProgressPayload.runtimeEventId` 与 History Replay 中同一事实的对应身份 MUST 相同；前端 MUST 使用该身份对同一 Rich Progress 事实去重。

#### Scenario: 已提交事实通过 Live SSE 发布
- **WHEN** DeepSearch 过程事实已成功提交并被发布为 `TOOL_PROGRESS`
- **THEN** Runtime Event 的 `eventId` 与 payload 的 `runtimeEventId` MUST 等于该事实的 `runtime_event_id`

#### Scenario: 同一事实出现在历史回放
- **WHEN** History Replay 投影已提交的 DeepSearch 过程事实
- **THEN** 投影出的 `TOOL_PROGRESS` MUST 使用与其 Live 版本相同的稳定事实身份和 presentation 字段

### Requirement: Runtime Event 正式传输 TOOL_PROGRESS
系统 SHALL 在 Runtime SSE、History Replay DTO、TypeScript Runtime Event 类型与输入校验中正式支持 `TOOL_PROGRESS`。该事件 MUST 包含工具调用归属、阶段、状态、受控 message、可选 artifact 关联、稳定事实身份和版本化 presentation 字段。

#### Scenario: 前端接收合法 Progress 事件
- **WHEN** SSE 收到符合 Runtime Event schema 的 `TOOL_PROGRESS`
- **THEN** 前端类型守卫 MUST 接受该事件并将其交给 Runtime reducer

#### Scenario: 事件缺少稳定身份或受控字段
- **WHEN** Live SSE 或 History DTO 中的 `TOOL_PROGRESS` 缺少 `runtimeEventId`、工具调用归属或必需阶段字段
- **THEN** 传输层 MUST 拒绝该无效事件并以受控错误处理，不得把原始载荷交给前端

### Requirement: Rich Tool Progress 与普通 Runtime Event 保持传输职责分离
系统 SHALL 仅为已经有持久化权威来源的 Rich Tool Progress 复用 `runtime_event_id` 作为稳定事件身份。普通 LLM、普通 Tool、Artifact 和 Run 事件 MUST 保持现有 Runtime Event 身份生成方式，除非其自身变更明确提供可持久化的事实身份。

#### Scenario: 发布普通工具终态
- **WHEN** 普通工具调用产生 `TOOL_RESULT`
- **THEN** 系统 MUST 不要求该事件伪造 `runtime_event_id` 或 Rich Progress presentation
