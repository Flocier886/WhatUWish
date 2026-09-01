## Why

当前 Agent 只有占位性质的 `Printer.send(type, content)` 和旧 `{eventType,payload}` SSE 输出。它们没有版本、Run 关联、顺序、受控 payload 或连接生命周期语义，不能让前端可靠展示正在执行的 Run，也不能成为后续 ledger replay 的统一展示语言。

项目已经具备 Run、LLM、工具和 artifact 的正式 ledger 事实，因此现在应将这些事实以安全、可扩展的 Runtime Event v1 对外发布，而不是继续叠加字符串 Printer 分支。

## What Changes

- 新增 Runtime Event v1 领域协议和受控 payload，将 Run、LLM、工具、artifact 和终态映射为统一、可去重、可排序的展示事件。
- 新增独立的运行事件发布器和 Run 范围会话，保证同一个 Run 的 sequence 与终态约束，并让发布失败不影响 Agent 和 ledger 主链路。
- 将事件发布接入“事实已成功落账”的边界，包含 Run 生命周期、LLM 调用、工具调用及 artifact 落账；artifact 只公开安全元数据。
- 新增标准 SSE 传输适配和生命周期管理，包含 SSE event/id/data 帧、心跳、断连/超时清理和幂等关闭。
- 将旧 Printer 和 `/api/v1/agent/auto_agent` 明确保留为 legacy 兼容边界；不替换、不双向桥接，也不重复执行业务。
- 为后续 ledger replay 固化同一展示语义，但本次不交付 replay API、前端真实数据源、用户取消接口或 artifact 下载/预览。

## Capabilities

### New Capabilities

- `runtime-event-printer`: 将已落账运行事实发布为版本化、安全、可实时传输且可被后续回放投影的 Runtime Event v1。
- `runtime-event-sse-lifecycle`: 为 Runtime Event v1 提供标准 SSE 帧、心跳、订阅资源清理和与业务终态分离的连接生命周期。

### Modified Capabilities

- 无。当前 OpenSpec 主规格中没有可修改的运行输出能力规格；旧输出 API 的兼容行为作为新能力的约束保留。

## Impact

- 影响 `ai-agent-station-study-domain` 的运行时、ledger 事实写入挂接点及 artifact recorder 返回语义。
- 影响 `ai-agent-station-study-case` 的应用级发布会话和异步执行编排。
- 影响 `ai-agent-station-study-trigger`，新增 v1 SSE 入口但不改写旧 `AiAgentController` API。
- 影响测试：新增协议映射、sequence、终态、artifact 脱敏、SSE 生命周期和旧流兼容测试。
- 不新增持久化表、消息队列或前端依赖。
