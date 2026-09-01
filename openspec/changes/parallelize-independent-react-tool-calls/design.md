## Context

当前 `ReActAgent.act(...)` 对一轮 `toolCalls` 逐个调用 `toolRunner.run(...)`，并在每次返回后立即将结果写入
`AgentContext.toolExecutionResults`、TOOL memory、`lastObservation` 和 trace。普通 Tool 的 Invocation 生命周期由
`DefaultToolRunner` 管理；Rich Tool 经 `RichToolRunner` 分流后由自身建立 Invocation、处理专属 SSE、执行投影与
Artifact。Runtime Event Session 使用原子 sequence，但同一 Run 的多个发布线程没有应用层的统一广播临界区。

当前 Artifact、Ledger、Rich Progress 与前端 operation 都已有稳定的 `toolCallId` / `toolInvocationId` 关联模型。
本阶段的难点不是重建这些模型，而是在并发前先固定生命周期身份和展示顺序，且不能将 Rich Tool 的业务职责上移到
公共 ReAct。

## Goals / Non-Goals

**Goals:**

- 对同一 ReAct 思考结果中多个独立 Tool Call 并发执行，并在下一轮决策前完成全部收敛。
- 在主线程按模型原始 call 顺序预备每次 Tool Invocation，并发布对应的 `TOOL_STARTED` 占位事实。
- 保持 Artifact、Rich Progress、Tool Result 的 invocation 归属；允许不同 invocation 的过程事件按真实完成时间交错。
- 在同一 Run 内串行化 Runtime Event 的去重、sequence 分配和 SSE 广播。
- 让 Live 与 Replay 都可按 `dispatchOrder` 稳定排列同轮 operation，同时不改变 Rich stage 的 invocation 内顺序。

**Non-Goals:**

- 不在公共调度器分析工具语义、推断读写依赖、按工具名称建立白名单/黑名单或强行拆分模型返回的批次。
- 不实现 PlanExecute 子任务 DAG、子 Agent、跨轮并发、取消协议、消息队列或新的运行账本。
- 不自动打开模型 provider 的 `parallelToolCalls`；默认模型返回行为保持当前兼容配置。
- 不将 DeepSearch 的相同 scope single-flight 实现为 ReAct 通用规则；它是 Rich Tool 自己的后续语义。

## Decisions

### 1. 使用一个已预备调用载体连接生命周期与执行

在既有 `agent.tool` 边界新增一个小的不可变 `PreparedToolExecution`，只保存本轮单次调用所需的
`ToolInvokeRequest`、已解析 Tool、已持久化 `ToolInvocationLedgerEntity` 或预备失败结果。`ToolRunner` 扩展为：

```text
prepare(toolCollection, request, context)
  -> 解析工具、创建唯一 RUNNING invocation、发布 TOOL_STARTED
execute(prepared, context)
  -> 只执行业务、登记该 invocation 的终态与产物
```

普通 Tool 由 `DefaultToolRunner` 预备和结束；Rich Tool 由 `RichToolRunner` 以其声明的 Tool type 预备，并把同一
Invocation 传入 `executeRich(...)`。`run(...)` 保留为兼容入口，内部组合 prepare + execute。

**理由：**当前 Rich Tool 与普通 Tool 的生命周期入口本来不同。仅在 ReAct 外层提前直接写 ledger 会复制来源类型
解析，也会迫使 ReAct 了解 Rich Tool；仅在线程中执行现有 `run(...)` 则无法先得到稳定 identity 和运行中占位。
一个载体和两阶段 Runner 是最小的公共收口。

**替代方案：**直接把现有 `for` 改成 `CompletableFuture.supplyAsync(toolRunner.run)`。拒绝，因为 Live 卡片的起始顺序
将依赖线程调度，Rich Progress 可能在其他调用的 started/result 间任意穿插，且 ReAct 无法在执行前确认整批 Invocation。

### 2. ReAct 只拥有批次调度与原序上下文收敛

`ReActAgent` 在主线程过滤无效 Tool Call、按模型返回顺序生成 `dispatchOrder`，依次 `prepare` 全部调用；随后使用
有界 Executor 对每个已预备调用执行 `execute`，等待 `allOf` 完成。worker 不得调用：

```text
context.appendToolExecutionResult
context.appendMemory
context.setLastObservation
trace(context).add
```

主线程从准备时的有序列表读取结果，按原 Tool Call 顺序追加上述上下文和 trace。失败结果与成功结果同样要占据其
原有位置，保证下一轮 LLM 消费的 TOOL message 顺序只取决于模型返回，而不取决于外部延迟。

**理由：**`CopyOnWriteArrayList` 只能避免容器并发异常，不能保证 LLM 上下文语义稳定。按原序收敛与 master 的
`executeToolOutcomes -> writeToolObservationToMemory` 一致。

### 3. 独立 invocation 可并发落账，单 Run 展示发布必须串行

Ledger、Artifact 和 Rich Progress 继续按 `toolInvocationId` / `toolCallId` 写入；其事务、幂等键和产物来源不改。
`RuntimeEventSessionRegistry.Session.publish(...)` 则在 Session 内串行执行以下临界段：身份校验、终态校验、事实去重、
sequence 分配、向 subscriber 广播。不同 Run 不互相阻塞。

**理由：**数据库事实可按 invocation 独立提交；SSE 是同一条字节流，必须让 sequence 赋值和实际广播拥有同一顺序。
这比新增消息队列或全局锁更小，且保持“先持久化、提交后推送”的既有 Rich Tool 语义。

### 4. 将 dispatchOrder 作为可选展示字段而非新的事件类型

`ToolStartedPayload` 和 `ToolResultPayload` 增加可选 `dispatchOrder`，由 `ToolInvocationLedgerEntity` 映射。前端
`RuntimeOperation` 保存该字段，并优先按它、再按 `firstSequence` 排列 operation。`TOOL_PROGRESS` 不重复携带该字段；
它通过 `toolInvocationId` 归入已存在的 operation，并在该 operation 内继续按 Rich event sequence 排列。

**理由：**字段是已有账本事实的安全展示投影，兼容旧历史中缺失 dispatchOrder 的情况；不需要前端按工具名猜测，也不
需要改变 Artifact / Rich presentation 合同。

### 5. Executor 受配置约束且 provider 开关后置

为 ReAct Tool Batch 注入专用的有界 Executor，默认上限为 3，并允许测试替换。它只承载阻塞型工具执行，不能复用
心跳 scheduler 或无界 common pool。`OpenAiChatOptionsFactory.parallelToolCalls` 在本阶段保持 `false`：先通过受控的
多 Tool Call 测试验证执行与展示，再由用户决定是否打开 provider 返回并发 Tool Call 的配置。

**理由：**当前工具包含 HTTP、Python Stream、对象存储与 MCP；有限并发能缩短独立调用等待，又不会把上游限流放大。

## Risks / Trade-offs

- **[同轮调用有真实数据依赖]** -> 本阶段不猜测依赖；依赖前一工具 Artifact 或 observation 的调用必须由下一轮
  ReAct 生成，未来复杂并发编排另行进入 PlanExecute / DAG 设计。
- **[Rich Tool 仍自行读当前 context 的已完成结果]** -> 该读取只能可靠消费前轮或主线程已收敛的结果；同 scope 的
  DeepSearch 并发去重保持为其自身后续改造，公共调度不加工具名分支。
- **[SSE subscriber 发送缓慢]** -> 单 Run 发布序列会短暂阻塞该 Run 后续展示事件，但不会阻塞工具执行或其他 Run；
  发送失败仍按现有逻辑移除订阅并保持 ledger fail-open。
- **[旧历史缺 dispatchOrder]** -> 前端回退 `firstSequence`，Replay 继续使用当前兼容排序，禁止因缺字段拒绝历史事件。
- **[Provider 不支持或未开启同轮 Tool Call]** -> 执行能力暂时不会被实际触发，但不影响既有单工具行为；后续开关是独立
  验收动作，而非本阶段完成条件。

## Migration Plan

1. 先扩展 Tool Runner 的两阶段调用边界和 Rich Tool 入参，保留单调用 `run(...)` 兼容入口。
2. 将 ReAct `act(...)` 切换为 prepare -> bounded futures -> ordered merge，并补普通/Rich/Artifact/Memory 回归。
3. 串行化单 Run Runtime Event 发布，扩展工具事件 payload 和前端 operation 排序，补 Live/Replay 定向测试。
4. 使用现有离线依赖完成 Java/前端测试；不执行安装、下载或默认开启 provider 并行。
5. 回滚仅需恢复 ReAct 到兼容 `run(...)` 路径；已有 Tool Invocation、Artifact 和 Runtime Event 均保持可读，不涉及数据库迁移。

## Open Questions

- provider `parallelToolCalls` 是否在本阶段验收后开放，由用户根据模型实际兼容性与真实任务效果决定；不是当前实现阻塞项。
- DeepSearch 相同 scope 的并发 claim 是否立即立项，取决于真实模型是否会在一轮重复发出同类调研调用；本阶段只保证不以
  公共工具名特判掩盖该边界。
