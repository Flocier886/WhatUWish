# 研究记录：Runtime Event Stream

## 决策一：以 RuntimeEvent v1 作为唯一展示语义

**Decision**: 新链路采用已有前端 `RuntimeEvent v1` 外壳：`schemaVersion`、`eventId`、`sequence`、`eventType`、时间和 Run 关联字段，payload 按事件类型受控。

**Rationale**: 前端 reducer 已具备按 `eventId` 去重、按 `sequence` 排序、终态保护和 artifact 白名单校验能力。统一外壳使实时与未来 replay 可以消费同一语义，而不要求前端解析遗留动态对象。

**Alternatives considered**:

- 复用旧 `{eventType, payload}`：缺少版本、关联 ID 和顺序，不能安全回放。
- 复刻 master 的动态 `resultMap`：历史兼容成本高，payload 语义不受限，无法满足 artifact 安全边界。
- 为每种消息设计不同顶层 JSON：客户端连接、排序、去重和演进成本更高。

## 决策二：事实先落账，展示事件后发布

**Decision**: `RUN_*`、`LLM_RESPONSE`、`TOOL_RESULT`、`ARTIFACT_CREATED` 分别只在相应 ledger 事实成功记录后派生；运行态 `Printer` 文本仅可映射为 `RUN_STATUS` 瞬态事件，不能替代事实事件。

**Rationale**: ledger 是本项目的权威事实层，也是后续 replay 唯一可靠来源。当前 ReAct 的 `tool`/`result` Printer 事件是未版本化运行时对象，时序早于部分 ledger 收敛，不能作为完整历史事实。

**Alternatives considered**:

- 在 ReAct 节点直接手写 SSE JSON：会把传输、展示协议和领域执行耦合，且无法保证持久化成功。
- 只从旧 Printer 转发：会丢失 LLM invocation、tool invocation 和 artifact 的正式关联。

## 决策三：per-run 发布会话持有原子 sequence，不写入新的事件表

**Decision**: 新的运行事件会话以 `runId` 为作用域，用原子计数分配从 1 开始的 sequence；`eventId` 在发布时生成并保持每次交付稳定。会话是实时基础设施，Run 结束或订阅关闭后释放。

**Rationale**: 现有 ledger 尚未持久化展示 sequence。实时期间需要严格可排序的单调序列；未来 replay 由 ledger 的正式时间、步骤和调用顺序重建语义序列，而不是读取这份短生命周期状态。

**Alternatives considered**:

- 用发生时间排序：并发场景不稳定，毫秒精度不足。
- 将 sequence 写进现有 ledger 表：会将展示传输细节耦合进事实模型，并引入本阶段不需要的 schema 迁移。

## 决策四：SSE 使用明确的生命周期管理，心跳不进入业务事件序列

**Decision**: 新运行事件入口使用标准 SSE 帧（`id`、`event`、`data`），注册 completion、timeout 和 error 回调；定期发送 SSE comment 心跳。连接关闭只关闭订阅并释放资源，默认不取消 Run，也不发布 `RUN_FAILED`。

**Rationale**: 当前 `ResponseBodyEmitter(Long.MAX_VALUE)` 没有断连回调和心跳，网关空闲断开无法诊断。浏览器主动断开是传输事实，不是业务运行失败。业务取消需要独立的 Run cancel policy、任务句柄和 ledger 状态，不能由本次暗中推断。

**Alternatives considered**:

- WebSocket：当前单向运行输出无需双向全双工，增加握手、授权和状态管理复杂度。
- 使用 `ResponseBodyEmitter` 但只追加 `keep-alive` header：不能解决中间层空闲超时或资源回收。
- 断连即取消运行：会错误中断可继续运行且可被后续 replay 的任务。

## 决策五：artifact 采用严格白名单投影

**Decision**: 仅发布 `artifactId`、stable reference、名称、类型、MIME、大小、摘要、可见性和源工具调用 ID；artifact recorder 需要返回或回调“真实已保存”的实体，才可发布 `ARTIFACT_CREATED`。

**Rationale**: 现有 artifact ledger 与 runtime descriptor 含 `storageRef`、`storageKey`、路径、下载/预览 URL 和可能的大正文。前端 reducer 已显式拒绝这些字段。

**Alternatives considered**:

- 直接序列化 `ArtifactLedgerEntity`：泄露存储和访问细节。
- 工具一生成就预告 artifact：记录失败时造成前端显示不存在的产物。

## 决策六：保留旧流，不建立双向桥接

**Decision**: 旧 `/api/v1/agent/auto_agent`、`AgentSessionStream`、`Printer`、`AgentResultWriter` 保持原行为。新 v1 入口和发布器独立接入正式事实挂接点；不将 v1 envelope 塞入旧 payload，也不把旧最终消息回灌为 v1 终态。

**Rationale**: 旧 `Printer` 与 `AgentResultWriter` 已经可能重复输出最终答案。双向桥接会放大重复、模糊事实来源并破坏兼容边界。

**Alternatives considered**:

- 直接替换旧接口：会破坏已有消费者。
- 从两条旧输出支路自动转发：无法可靠去重，且 payload 安全性不可控。
