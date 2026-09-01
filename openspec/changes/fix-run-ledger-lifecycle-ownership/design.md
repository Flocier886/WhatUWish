# Run Ledger 生命周期单一所有权设计

## 1. 设计决策

本次明确采用以下所有权模型：

```text
Application Execute Strategy
  -> 构造 AgentContext
  -> 设置 requestId / runId / traceId / sessionId
  -> 绑定 printer / stream / resultWriter
  -> 调用 Domain Execute Strategy
  -> 不直接记录 run start / finish

Domain Execute Strategy / Workflow
  -> 准备 ledger context
  -> recordRunStarted
  -> memory 注入
  -> 执行业务 workflow
  -> recordRunFinished
```

也就是说，**domain 执行策略是 run lifecycle owner**。application 入口只负责入口适配和上下文构造。

选择 domain 作为 owner 的原因：

- memory 注入、业务 workflow、最终 result 都在 domain 层更完整。
- domain 层能覆盖 app 入口、测试入口和其他非 HTTP/stream 调用路径。
- run finish 需要拿到业务执行结果或异常，domain 层更接近真实完成语义。
- 这与当前 `FixedAgentExecuteStrategy`、`AutoAgentExecuteStrategy`、`FlowExecuteStrategy` 等 domain 策略的写法更一致。

## 2. 职责边界

### 2.1 Application 层保留职责

application 入口可以做：

- 接收外部 `AgentExecuteCommand`
- 生成 `requestId`
- 生成 `runId`
- 初始化 `AgentContext`
- 设置 `sessionId / traceId / query / task / maxStep`
- 设置 `runId`、`agentId` 等 attributes
- 创建 stream printer / result writer
- 调用 domain 执行策略
- 打印入口级日志
- 透传异常

application 入口不再做：

- `recordRunStarted(...)`
- `recordRunFinished(...)`
- session 统计回写
- run 状态兜底更新

### 2.2 Domain 层保留职责

domain workflow / execute strategy 负责：

- 补齐缺失的 `sessionId / requestId / traceId / runId`
- 设置 `agentId`
- 创建或触达 run ledger
- 执行前构建 memoryPrompt
- 调用业务 workflow
- 成功时记录 `COMPLETED`
- 失败时记录 `FAILED`
- 确保最终结果写入 resultWriter 的现有行为不被破坏

### 2.3 LedgerRecordingService 保留职责

`LedgerRecordingService` 负责：

- run start 幂等创建
- run finish 幂等更新
- session start 触达
- session finish 统计一致性维护

它不应该依赖调用方绝对不重复。ledger 是基础设施层，必须能承受重复调用。

## 3. recordRunFinished 幂等策略

### 3.1 当前风险

当前逻辑大致是：

```text
recordRunFinished
  -> find run by runId
  -> update run status / summary / error
  -> touchSessionOnRunFinish
      -> finishedRunCount + 1 或 failedRunCount + 1
```

风险点在于：即使 run 已经是终态，重复调用仍会重复增加 session 计数。

### 3.2 推荐策略：按 run 状态转换决定是否更新 session 计数

`recordRunFinished` 应先读取旧 run 状态，再判断这次 finish 是否构成“首次进入终态”或“终态转换”。

建议定义状态语义：

```text
RUNNING / RECORDED / null -> 非终态
COMPLETED / FAILED / ERROR / CANCELLED -> 终态
```

首次从非终态进入终态时：

- 更新 run。
- 更新 session latest summary / latest request / last active。
- 根据终态增加对应计数。

重复写入相同终态时：

- 可以更新 run summary / error / finishedAt / ext 中的必要字段，或者保留 first finish 信息。
- 不再增加 session 计数。

从一个终态转换到另一个终态时：

- 优先避免发生这种情况。
- 如果必须容忍，则用“统计重算”或“计数差额修正”保证 session 计数一致。

本次推荐更稳的方案：**finish 后重算 session 统计**。

## 4. session 统计维护策略

### 4.1 优先方案：基于 run 表重算当前 session 统计

当某个 run finish 后，session 的 `finishedRunCount / failedRunCount / runCount` 不通过简单 `+1` 得出，而是基于当前 session 下的 run 记录重算：

- `runCount`：该 session 下 run 总数。
- `finishedRunCount`：终态为 `COMPLETED` 的 run 数。
- `failedRunCount`：终态为 `FAILED / ERROR / CANCELLED` 的 run 数。

优点：

- 天然幂等。
- 能修正历史重复 finish 带来的漂移。
- 对终态转换更安全。
- 后续新增取消、中断状态时更容易扩展。

代价：

- repository 需要增加按 session 统计 run 状态的查询能力。
- finish 时多一次轻量查询。

考虑当前项目规模和 ledger 正式化目标，这个代价可以接受。

### 4.2 兼容方案：首次终态标记 + 差额修正

如果短期不想新增统计查询，也可以：

- 读取旧状态。
- 如果旧状态已经是终态且新状态相同，不更新计数。
- 如果旧状态为 `COMPLETED`，新状态为失败终态，则 `finishedRunCount - 1`，`failedRunCount + 1`。
- 反向同理。

这个方案改动小，但更容易在历史数据或异常状态下继续漂移。因此只作为备选。

## 5. Repository 能力调整

推荐为 `IRunLedgerRepository` 增加最小统计能力：

```text
RunLedgerStats countBySessionId(String sessionId)
```

或者先使用已有 `queryRuns(sessionId)` 在 domain 层重算，但更推荐 repository 层暴露聚合结果，避免拉取大量 run 记录。

`RunLedgerStats` 建议字段：

- `runCount`
- `finishedRunCount`
- `failedRunCount`

失败状态集合在 domain 层统一定义，不散落在 SQL 里更灵活；但如果用 SQL 聚合，也要保持状态常量清晰。

## 6. ReAct 链路调整

### 6.1 application ReactAgentExecuteStrategy

调整后：

- 保留 `AgentContext` 构建。
- 保留 `runId` attribute 设置。
- 保留日志。
- 移除 `ledgerFactService.recordRunStarted(...)`。
- 移除成功路径 `recordRunFinished(...)`。
- 移除异常路径 `recordRunFinished(...)`。
- 保留异常日志和 rethrow。

### 6.2 domain ReactAgentWorkflowExecuteStrategy

调整后：

- 继续在 `prepareLedgerContext(...)` 后调用 `recordRunStarted(...)`。
- 继续在成功路径调用 `recordRunFinished(..., COMPLETED, result, ...)`。
- 继续在异常路径调用 `recordRunFinished(..., FAILED, ...)`。
- 作为 ReAct run lifecycle 唯一 owner。

### 6.3 其他 domain 执行策略

需要检查：

- `FixedAgentExecuteStrategy`
- `AutoAgentExecuteStrategy`
- `FlowExecuteStrategy`
- `WorkflowAgentExecuteStrategy`

原则是：同一执行路径只能有一个 owner。如果某条路径没有 application 包装层重复记录，则保持现状。

## 7. 失败与异常处理

如果 domain strategy 在 `recordRunStarted(...)` 之前抛错：

- application 可以记录入口异常日志。
- 本次不要求 application 兜底写 failed run，因为那会重新引入双 owner。
- 如需兜底，后续应设计统一的 `ExecutionLifecycleGuard`，而不是散落在 application 层。

如果 `recordRunFinished(...)` 自身异常：

- ledger 写入异常仍应遵循现有原则：记录日志，默认不破坏主业务执行。
- 幂等策略不应引入主链路阻断。

## 8. 测试策略

### 8.1 单元测试

覆盖：

- `recordRunFinished` 首次 `COMPLETED` 后 session finished 数正确。
- 重复 `COMPLETED` 不重复增加 session finished 数。
- 首次 `FAILED` 后 session failed 数正确。
- 重复 `FAILED` 不重复增加 session failed 数。
- `RUNNING -> COMPLETED -> FAILED` 等异常转换后统计仍与 run 表一致。
- 找不到 run 时隐式创建或更新行为仍符合现有兼容策略。

### 8.2 链路测试

覆盖：

- ReAct application 入口调用 domain workflow 后，同一 run 只产生一次 finish 统计。
- domain workflow 直接调用仍能正常 start / finish。
- memoryPrompt 构建不受 run lifecycle owner 调整影响。

## 9. 与后续工作的关系

本次是 ledger 正式化的基础修正。完成后再推进：

- artifact 真实产物落账。
- memory 抽取降噪。
- ledger replay / timeline 投影。

这些后续能力都依赖 run/session 统计可信，因此本次变更应优先完成。

