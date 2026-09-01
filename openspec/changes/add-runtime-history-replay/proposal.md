## Why

Runtime Event v1 的实时 SSE 链路已经能够展示正在执行的 Run，但浏览器刷新、切换会话或重新打开前端后，已经持久化在 ledger 中的运行事实尚不能恢复为同一套界面。当前前端的会话、Run 和 Replay 仅保存在进程内 Map，`getRunReplay` 仍是占位实现，导致历史能力与实时能力断开。

项目现阶段是本地单用户模式，但用户仍可创建多个独立会话窗口；每个窗口必须使用不同的 `sessionId`，其 Run 和历史记录不得混入其他会话。本次需要在不重做 ledger、不暴露 artifact 内部存储信息、也不引入登录系统的前提下，建立正式的历史查询和展示投影链路。

## What Changes

- 新增 Runtime 历史查询 API：会话列表、会话详情和单 Run 回放；所有数据均由后端从 session/run/LLM/tool/artifact ledger 读取并投影，前端不直接读取数据库或本地 artifact storage。
- 新增历史展示装配层，将领域回放时间线转换为安全、版本化、可被现有 reducer 消费的 Runtime Event v1 历史事件，统一实时与历史的展示语义。
- 从现在起将每次 Run 的原始任务文本作为该 Run 的受控事实持久化，防止多轮 Session 以“最近问题”错误回填历史 Run；既有缺失记录显式标记为不完整而不猜测。
- 收紧 Replay artifact 投影：历史返回只包含白名单元数据，不返回 `storageRef`、`storageKey`、本地路径、正文或下载/预览 URL；可见 artifact 即使暂不支持下载也应可作为历史产物显示。
- 明确失败 Run 的历史终态语义：一个 Run 在历史回放中最多产生一个终态事件，失败时使用 `RUN_FAILED`，不再同时伪装为 `RUN_COMPLETED`。
- 将前端正式 Runtime 数据源接入历史 API；保留新建但尚未执行的本地会话，合并后端已持久化会话，确保新窗口不会复用或串入既有 session。
- **不引入登录、访客或多租户认证**。本版本明确为本地单用户读取范围，同时将访问范围判断收口在后端查询应用层，为后续身份上下文接入保留边界。

## Capabilities

### New Capabilities

- `runtime-history-replay`: 为本地单用户 Runtime 提供按 session / Run 隔离的历史查询、稳定的 Runtime Event v1 回放投影、终态兜底与安全 artifact 展示元数据。
- `runtime-history-frontend-sync`: 让前端正式数据源加载会话列表、会话回放和单 Run 回放，并将历史事件送入与实时 SSE 共用的 reducer 和渲染路径。

### Modified Capabilities

- 无。既有 `runtime-event-printer` 和 `runtime-event-sse-lifecycle` 约束实时输出；本变更新增只读 HTTP 历史能力，不改变实时 SSE 或 legacy API 的语义。

## Impact

- 影响 `ai-agent-station-study-domain`：复用 `ExecutionLedgerReadService`、`ExecutionReplayService` 和现有 projector，补充受控的历史展示适配及 artifact 投影规则。
- 影响 `ai-agent-station-study-case`：新增只读 Runtime 历史查询应用服务与 DTO 装配边界，不让 Controller 直接拼接 ledger entity。
- 影响 `ai-agent-station-study-trigger`：在现有 `/api/v1/runtime-events` 命名空间增加只读历史端点；不改动旧 `AiAgentController` 或 `/api/v1/agent/auto_agent`。
- 影响 `frontend`：将 `RuntimeEventApiDataSource` 的内存占位历史方法替换为 HTTP 调用，保留当前实时 SSE 和统一 reducer。
- 影响测试：新增历史投影安全性、session 隔离、Run 终态、前端 hydrate 和浏览器重启后的历史恢复测试。
