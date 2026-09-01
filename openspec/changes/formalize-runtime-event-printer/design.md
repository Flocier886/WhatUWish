## Context

当前 `Printer` 是领域运行时对象到旧 `AgentSessionStream` 的薄透传，只有 `send(type, content)`。旧 `ResponseBodyEmitter` 帧没有版本、关联字段和排序；连接也没有 heartbeat、completion、timeout 或 error 生命周期回调。与此同时，Run、LLM、Tool 和 Artifact 已有正式 ledger，且 LLM/Tool 写入会返回 invocation 实体，artifact recorder 当前不返回持久化结果。

前端已定义 RuntimeEvent v1，并对 eventId、sequence、关联 ID、终态以及 artifact 安全字段有明确假设。未来 replay 应从 ledger 投影为同一展示语义，不能复用日志文本或遗留动态 payload。

## Goals / Non-Goals

**Goals:**

- 提供独立、版本化、受控的 Runtime Event v1 领域模型和发布端口。
- 让 Run、LLM、Tool、Artifact 和终态只在其事实成功落账后发布。
- 提供 Run 范围内原子 sequence、终态保护、多订阅安全投递和 fail-open 失败隔离。
- 提供标准 SSE 帧、心跳、订阅关闭和资源释放，不把传输断开误认为 Run 失败。
- 保持旧 Printer、AgentSessionStream、AgentResultWriter 和 `/auto_agent` 行为兼容。

**Non-Goals:**

- 不实现 replay HTTP API、前端真实 data source 或页面交互。
- 不新增 token delta；当前 LLM runtime 不支持 `stream=true`。
- 不实现用户取消 Run、断连即取消、取消状态或任务句柄注册表。
- 不向前端暴露 artifact 正文、存储引用、路径、下载/预览 URL。
- 不新增展示事件持久化表或消息队列。

## Decisions

### 1. 新事件替代占位 Printer 作为正式输出模型

domain 新增 `RuntimeEvent`、事件类型、各类 payload、事件映射器和 `RuntimeEventPublisher` 端口。`Printer` 保留在 legacy 包中，不扩展为新协议入口。case 层提供 publisher session 和 SSE adapter，trigger 层只管理 HTTP。

选择该方式是为了让事实、展示语义和传输分离。将 v1 硬塞到旧 `Printer.send` 会持续污染领域层，并让遗留 payload 继续控制新 API。

### 2. 事实成功写入后才发布

`LedgerFactService` / `LedgerRecordingService` 在各项事实成功写入后调用事件发布端口；LLM 和 Tool 使用已返回的 ledger entity，Artifact recorder 返回实际成功保存的 `ArtifactLedgerEntity` 列表。发布失败被捕获并记录，不回滚 ledger，也不停止 Agent。

不从 ReAct 的旧 `emit("tool", result)` 或 `result/complete` 直接派生事实，因为它们缺少正式 invocation ID、可能早于落账，也与 `AgentResultWriter` 产生重复终态。

### 3. Run 范围会话管理 sequence 和终态

case 层通过 `RuntimeEventSessionRegistry` 按 runId 管理发布会话。会话创建后分配从 1 起的 sequence，使用原子计数确保同一 Run 并发发布仍不重复；终态状态机拒绝第二个终态及终态后的过程事件。运行结束后会话可保留到最后订阅关闭或有界的清理策略触发，但不得被当作 ledger。

不将 sequence 写入 ledger：这是实时展示传输顺序，不是既有事实模型字段；replay 将基于持久化事实重新投影。

### 4. SSE 是单向展示传输，心跳不进入业务序列

新入口输出 `id`、`event: runtime-event` 和 JSON `data`。每个订阅持有 emitter 生命周期回调，定期发送 SSE comment heartbeat。completion、timeout、error 和发送异常均幂等关闭订阅并取消心跳。连接断开只影响该订阅，不发布失败终态，也不取消运行。

选择 SSE 而不是 WebSocket，因为当前只有服务器到前端的运行展示。业务取消若要加入，需单独定义命令、权限、Future 注册和 `CANCELLED` 事实，不能以连接断开推断。

### 5. artifact 映射使用编译期 DTO 和白名单

映射器只读取 `ArtifactLedgerEntity` 的安全字段。禁止将 ledger entity、descriptor、ToolExecutionResult 或 `Map` 直接序列化到 RuntimeEvent。artifact 事件只有 recorder 确认保存后生成。

这种显式映射比黑名单过滤更可靠，且能保证未来新增 storage 字段不会被默认泄露。

### 6. 新旧链路并行，不做双向桥接

旧 API 继续产生旧 `{eventType,payload}` 帧。新 v1 API 只消费统一事实发布端口；不把 legacy `message/result/complete` 再转换成新事件。这样避免旧 Printer 与 ResultWriter 的最终消息重复，同时保留渐进迁移空间。

## Risks / Trade-offs

- [实时 sequence 未持久化] → 实时使用会话原子序号；replay 使用 ledger 的步骤、调用顺序和时间投影，不承诺复用实时 eventId。
- [artifact 记录 currently fail-open] → recorder 逐项返回成功实体，失败项不发布并保留 warning 日志。
- [在多个写入点引入 publisher] → 仅挂在 LedgerFactService/Recorder 的成功边界，禁止在 ReAct 节点或 Controller 手拼事件。
- [断连后 Run 继续执行] → 明确为当前策略；日志记录订阅关闭，后续取消能力以独立 change 引入。
- [慢客户端发送占用线程] → 单订阅失败或关闭只影响自身；publisher 不得将发送异常抛回业务主链路。

## Migration Plan

1. 先增加模型、映射器、会话发布器和单测，不修改旧 API。
2. 接入 ledger 成功边界，优先覆盖 ReAct 所使用的 Run/LLM/Tool/Artifact 路径。
3. 增加独立 v1 SSE endpoint 和生命周期测试，旧 endpoint 保持不变。
4. 以代表性真实 ReAct Run 验证事件完整性、artifact 脱敏和 legacy 回归。
5. 后续 replay change 复用事件映射器和契约，不读取实时会话状态。

回滚方式：移除新 v1 endpoint 的路由或关闭其订阅；不影响 ledger 数据和旧 `/auto_agent`。新发布失败本身也是 fail-open，不会阻断既有 Agent 工作流。

## Open Questions

- 后续“创建 Run”和“订阅 Run”的 HTTP 形态（单 POST SSE 或先创建再订阅）由前端真实接线 change 决定；本次只固定 SSE event contract。
- Run 取消、断连取消与 `CANCELLED` ledger 状态需要单独规格，不能在本次隐式实现。

## Verification

- 已通过 `mvn -pl ai-agent-station-study-domain,ai-agent-station-study-case,ai-agent-station-study-trigger -am -DskipTests compile`，确认 domain、case、trigger 的生产代码可编译。
- 已通过 `mvn -pl ai-agent-station-study-case -am -Dtest=RuntimeEventSessionRegistryTest -Dsurefire.failIfNoSpecifiedTests=false test`：2 个测试覆盖 v1 envelope、Run 内 sequence、重复事实去重、终态保护、订阅发送故障隔离和 artifact 白名单。
- 已对照 `frontend/src/domain/runtime/types.ts`：事件类别、envelope 字段及各 payload 字段与 v1 消费契约一致；未引入 artifact 禁止字段。
- 尚未执行真实 ReAct + 外部 LLM + 工具 + artifact 的 HTTP SSE 集成演练，因为它需要当前环境有效的 Agent、模型和外部工具配置；该项保留在任务清单中。
