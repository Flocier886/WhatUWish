# Run 中断、传输保活与运行韧性未来优化记录

> **记录时间：2026-09-05。**
>
> 本文用于保存当前项目源码复习过程中形成的未来优化判断，并辅助面试准备。它不是当前版本的实现规格，
> 不表示文中能力已经完成，也不授权自动修改业务代码、数据库、部署配置或 OpenSpec 状态。
>
> 当前完成事实仍以各阶段 release handoff 和真实验收记录为准。未来真正实施前，应重新审计当时的代码、
> 产品需求、部署形态和数据库状态，并建立独立 OpenSpec change。

## 1. 讨论结论与术语边界

本文所说的“停止”或“中断”是：**终止当前 Run 的后续编排，保留已经提交的事实和产物，并允许用户以后在
同一 Session 中创建一个新 Run，通过 Ledger Memory 理解前序进度。**

它不是以下能力：

- 不是挂起 Java 线程、Python 线程或外部模型推理；
- 不是保存调用栈、局部变量和网络连接后原地恢复；
- 不是工作流 checkpoint resume；
- 不是把同一个 `runId` 从某个精确步骤重新唤醒；
- 不是回滚已经执行的 Tool、副作用或已经登记的 Artifact。

因此产品文案宜使用“停止任务”或“中断任务”，运行终态宜使用 `CANCELLED`，避免使用会暗示存在
`RESUME` 的 `PAUSED`。

用户之后输入“继续”时，语义应当是：

```text
Run A：用户主动中断，终态为 CANCELLED
  -> 已提交事实、Tool observation、Rich Progress、Artifact 保留
  -> 用户在同一 Session 输入“继续”
  -> 创建新的 Run B（新 runId、新 requestId）
  -> Run B 从同 Session 的 Ledger Memory 读取 Run A 的受控历史投影
  -> 模型重新规划剩余任务
```

这是一种**基于事实记忆的语义续接**，不是同一执行实例的断点续跑。

## 2. 当前已经验证或可由代码确认的事实

### 2.1 Java 到前端的 Runtime Event 输出

- `RuntimeEventController` 为每次 Runtime 请求生成 `runId` 和 `requestId`，创建
  `ResponseBodyEmitter`，建立 `RuntimeEventScope` 后异步 dispatch Agent。
- 一个 Run 的 LLM、Tool Start、Tool Progress、Tool Result、Artifact 和 Run 终态通过同一个逻辑
  Runtime Event 通道复用输出，而不是每种消息单独建立连接。
- `RuntimeEventSessionRegistry` 以 `runId` 维护实时 Session、单调 sequence、终态约束、事实投影去重和
  subscriber 集合。当前前端通常只有一个订阅，但 Registry 结构允许同一 Run 存在多个 subscriber。
- `Session.publish(...)` 的 `synchronized` 只串行化同一 Run 的事件身份校验、去重、sequence 分配和广播；
  不同 Run 之间没有全局锁。
- 前端 `RuntimeProvider` 中的 `AbortController` 取消的是浏览器对 SSE 响应体的读取。它不是正式业务取消，
  不会自动终止服务端 Run、ReAct、LLM 或 Tool。
- 非主动 SSE 断开时，前端会读取单 Run History Replay 回补已经提交的过程；这不代表恢复了实时订阅。

### 2.2 SSE 心跳的当前职责

- `RuntimeEventSessionRegistry` 当前每 15 秒触发一次 Java 到前端的心跳。
- `RuntimeEventSseEmitterSubscription` 将其写为 SSE 注释帧，例如 `: heartbeat <time>`。
- 前端不会把注释帧当成业务 Runtime Event；其作用是让空闲 HTTP/SSE 连接持续产生网络流量，降低 Nginx、
  Gateway、负载均衡或服务端空闲超时提前清理连接的概率，并通过写失败帮助发现失效 subscriber。
- 心跳不是 Agent 进度，不进入 Ledger，不进入 History Replay，也不应成为用户可见操作。
- 心跳或业务事件写入失败时，当前 Registry 会移除失效 subscriber；SSE 适配器关闭时会取消自己的心跳任务和
  Registry subscription。
- 网络断开可能来自刷新页面、浏览器休眠、网络切换或代理超时，所以**死连接默认只清理订阅，不应自动取消
  后台 Run**。只有显式 Cancel API 才代表用户要求停止任务。
- Python Rich Tool 到 Java 的 SSE 当前没有与 Java 到前端相同的周期心跳。DeepSearch、Report 和图片生成主要在
 产生 progress、delta、artifact、result 等业务数据时写流；本地直连通常不明显，经过代理部署时可能受到空闲
 连接超时影响。

### 2.3 当前并发 Tool 的真实执行语义

当前 ReAct 同轮 Tool 调用大致如下：

```text
模型返回有序 Tool Calls
  -> 按模型原顺序 prepare
  -> 每个 Tool 预创建自己的 ToolInvocationLedger(RUNNING)
  -> 持久化成功后发布各自 TOOL_STARTED
  -> 使用 ReActToolBatchExecutor 有界并发执行
  -> 每个 Tool 独立保存 Progress、Result 和 Artifact
  -> 等待整批 Tool 结束
  -> 按模型原调用顺序串行写入 TOOL memory、lastObservation、结果集合和 trace
  -> 进入下一轮 LLM
```

因此后发 Tool 可以先完成，Live SSE 可以按实际完成顺序展示；但下一轮 LLM 获得的 observation 仍按模型调用
顺序确定性拼装。一个 worker 异常不会自动取消同批其他 worker。

这里存在三个不同层面的“顺序/去重”，不应混为一谈：

1. `dispatchOrder` 保存模型原始调用顺序，用于后续确定性汇总和展示组织；
2. Runtime Session 的同步发布为当前 Live Run 分配单调 sequence，并以 `factKey` 去除当前进程内的重复投影；
3. Run、Tool、Artifact 和 Rich Progress 各自在 Ledger 层使用业务幂等键、稳定身份或数据库唯一约束。

`synchronized publish(...)` 不解决 Tool 之间的业务资源冲突。例如两个 Tool 同时修改同一文件、同一外部对象或
同一业务记录，仍需由工具准入规则、文件命名、事务、乐观锁、业务幂等键或调度策略处理。并发只应开放给
确认没有数据依赖和资源冲突的调用。

### 2.4 当前 Ledger 与 Memory 基础

- Run、LLM、Tool、Rich Progress 和 Artifact 已有分层事实模型；Rich Progress 已采用“先事务持久化，再发布
  Runtime Event”的规则。
- Tool 在真正执行前已有 `RUNNING` Invocation，因此进程异常后可以识别没有收口的 Tool。
- 当前普通 LLM/ToolAsk 是模型调用返回后才记录 LLM Invocation；若进程在阻塞调用期间崩溃，当前 Ledger 可能
  没有留下该次 LLM 调用的正式开始事实。
- `MemoryFacade` 通过 `LedgerMemoryExtractor` 读取同一 `sessionId` 的历史 Run，并排除正在构建上下文的当前
  `runId`。
- 当前 Memory 投影包含历史 Run 状态和摘要、LLM Cycle、Tool 状态/参数/observation、失败信息和可复用
  Artifact 引用，并经过 `MemoryInjectionBudgetPolicy` 控制注入预算。
- 当前 `SessionHistoryMemory.RunHistory` 没有显式携带 Run Ledger 中的原始 `queryText`；用户只输入“继续”时，
  这会削弱模型对上一任务原文的理解。
- 当前 Ledger Memory 不直接读取 `runtime_event_ledger` 的全部 Rich Progress。它主要读取 Run、LLM、Tool 和
  Artifact 结构。因此 Rich Tool 中断后的“做到哪一步”需要通过受控取消 observation/summary 衔接，或未来
  选择少量高决策价值阶段事实进入专属 Memory 投影，不能把全部过程事件和正文直接塞入 Prompt。

## 3. 当前尚未实现的能力

以下均为未来优化点，当前不能在项目介绍中声称已经完成：

- 用户从前端显式停止正在运行的 Run；
- `CANCELLING`、`CANCELLED`、`INTERRUPTED` 的完整 Run/Tool/LLM 状态合同；
- 按 `runId` 定位执行 Future、CancellationToken 和下游请求句柄的 Active Run Registry；
- 对正在运行的 LLM、普通 Tool、Rich Tool HTTP 和 Python 工作流进行统一协作式取消；
- 客户端请求幂等键，防止网络重试创建两个不同 Run；
- 同一 Session 只允许一个活动 Run 的 single-flight/lease；
- Java 服务崩溃重启后对遗留 `RUNNING` 事实的自动收口；
- Python 到 Java 的 Rich Tool SSE 周期心跳；
- 多实例环境下的分布式取消路由、Session lease 和实例故障接管。

## 4. 未来的 Run 中断方案

### 4.1 独立控制面，不通过 SSE 反向传递

Java 到前端的 SSE 是单向输出数据面。停止命令应使用独立控制接口：

```http
POST /api/v1/runtime-events/runs/{runId}/cancel
Content-Type: application/json

{
  "reason": "USER_REQUEST"
}
```

建议语义：

- 活动 Run：返回 `202 Accepted` 和 `CANCELLING`；
- 已经请求停止：幂等返回当前状态；
- 已经正常终止：返回真实终态，不覆盖为 `CANCELLED`；
- Run 不存在或不属于当前用户：返回受控的 `404/403`；
- Cancel API 只发起控制命令，不长时间阻塞等待所有底层资源释放。

Cancel API 不应立即关闭前端 SSE。SSE 应继续接收 `CANCELLING` 和最终 `RUN_CANCELLED`；终态发布后再由 SSE
适配器自然关闭。若这期间连接断开，前端通过 Replay 查询最终状态。

### 4.2 Active Run Registry 与 CancellationToken

单实例下可增加轻量的 `ActiveRunRegistry`：

```text
runId -> RunControl

RunControl
  - CancellationToken
  - 主执行 Future
  - 当前活动 LLM/Tool/Rich HTTP 的 CancelHandle 集合
  - 当前实例 ID 和必要的执行状态
```

`CancellationToken` 可以以 `AtomicBoolean` 保存请求状态和受控 reason。它的成本只是每个活动 Run 的少量内存，
不等同于保存可恢复执行现场。

运行调度需要从只调用 `Executor.execute(...)` 调整为能够保存 `Future` 或等价句柄，并在 `finally` 中从 Registry
清理。Registry 只负责活动执行控制，历史权威仍是 Ledger。

### 4.3 Java 主循环中的协作式检查点

同一个 token 应放入 `AgentContext`，至少在以下边界检查：

- ReAct 每轮开始前；
- 发起 LLM 前和 LLM 返回后；
- prepare/dispatch Tool 前；
- Tool 返回、拼接 observation 和进入下一轮 LLM 前；
- Artifact 写入或其他不可逆副作用前；
- Run 写入正常完成终态前。

取消后不得再开始新的 LLM/Tool，也不得把迟到结果加入 `lastObservation`、Agent memory 或最终回答。

### 4.4 正在执行的 LLM 请求

取消 LLM 需要区分两个承诺：

1. 本系统停止等待并不再消费结果；
2. Provider 服务端是否真正停止推理和计费。

第一项通常可实现，第二项取决于 SDK、HTTP Client 和 Provider。未来可优先使用能返回 `Call`、`Future`、
`Disposable` 或响应流订阅的客户端，并把 CancelHandle 登记到 `RunControl`。取消时关闭请求/响应流；不支持
取消的请求则等待返回或超时，返回后检查 token 并丢弃迟到结果。

为了让异常中断也有事实，LLM 应向 Tool 生命周期靠拢：

```text
调用前：预创建 LlmInvocationLedger(RUNNING)
成功后：RUNNING -> SUCCESS
用户停止：RUNNING -> CANCELLED
调用失败：RUNNING -> FAILED
服务崩溃：RUNNING -> INTERRUPTED/UNKNOWN
```

未完成的模型正文不应作为成功响应写入 Ledger、observation、Memory 或 Runtime Event；但“调用已经开始并因
用户停止”本身应成为 Invocation 事实。客户端快速取消也不能被包装成 Provider 一定停止计算或一定不计费。

### 4.5 同轮并发 Tool 的取消收口

当前 `CompletableFuture.allOf(...).join()` 会等待整批 Tool 返回。未来需要保存底层可取消任务句柄并进行取消
感知等待，而不能只调用 `CompletableFuture.cancel(true)` 后假设 supplier 一定被打断。

取消发生时：

- 已完成并已落账的 Tool 保持 `SUCCESS/FAILED` 原终态；
- 还在队列中的 Tool 不再启动，并收口为 `CANCELLED` 或不创建 Invocation，取决于取消发生时是否已 prepare；
- 已预创建并正在执行的 Tool 接收 token/CancelHandle，最终收口为 `CANCELLED`；
- 已产生并正式登记的 Artifact 保留；
- 未完成原子发布的临时文件不能伪装成 Artifact；
- 迟到结果不能覆盖取消终态，也不能进入下一轮 observation。

Run、Tool、LLM 的终态更新应使用条件更新或乐观锁，保证 `COMPLETED/FAILED/CANCELLED/INTERRUPTED` 互相不能
覆盖。谁先合法提交终态，谁成为权威结果。

### 4.6 Java 到 Python 的跨进程取消

Java 内存中的 token 不能直接传到 Python 进程。可以逐步采用：

- Java 关闭当前 Rich Tool HTTP/SSE 响应流，让 Python 检测客户端断开；
- Python 按 `executionId` 提供显式 Cancel API，由 Java 的 Rich Tool CancelHandle 调用；
- Python 工作流内部维护自己的 CancellationToken，并在 LLM、搜索、抓取、写 Artifact 等节点边界检查；
- 对已经开始且不可取消的阻塞 Provider 调用依赖超时，返回后拒绝继续推进。

当前 DeepSearch 已存在断连 CancellationToken 基础；Report 和图片生成在 SSE 断开时主要停止输出，其后台 worker
未形成相同的完整协作式取消语义。未来应按 Rich Tool 公共协议抽象，而不是在 Java 公共调度器里按工具名硬编码。

### 4.7 Run 状态与事实截止线

建议状态机：

```text
QUEUED -> RUNNING -> COMPLETED
                  -> FAILED
                  -> CANCELLING -> CANCELLED
                  -> INTERRUPTED
```

- `CANCELLED` 表示用户显式停止，不应统计为普通系统失败；
- `INTERRUPTED` 表示服务崩溃、实例退出等基础设施中断；
- `CANCELLING` 是短暂控制状态，不是最终结果；
- 前端断网或取消 SSE subscription 不改变 Run 状态；
- 取消之前已经提交的事实全部保留，不做业务回滚；
- 取消之后返回的外部结果默认不再形成 Agent 成功 observation 或最终交付；若外部副作用实际已经发生，必要时
  记录受控的 late/unknown 诊断事实，但不能把整个 Run 恢复为成功。

Runtime Event、Replay 和前端状态至少需要识别 `RUN_CANCELLED`。不能只给数据库写入 `CANCELLED`，因为当前
Run 终态 Mapper 主要围绕 `COMPLETED/FAILED` 设计，未知状态可能被错误投影为完成。

### 4.8 中断后的自然 Memory 续接

未来取消 Run 的 Memory 投影应优先包含：

```text
上一 Run 状态：用户主动中断
上一任务原文：……
已经完成：……
已确认 observation：……
已产生可复用 Artifact：……
中断时所在阶段：……
明确未完成：……
```

需要补齐：

- 将 Run `queryText` 纳入 `SessionHistoryMemory.RunHistory`；
- 为 `CANCELLED` 和 `INTERRUPTED` 提供独立语义，不混入“失败经验”；
- 将仍为 `RUNNING` 的 Tool/LLM 在取消或启动恢复时收口；
- 从最后已提交 Rich Progress 生成受控阶段摘要，或写入被取消 Tool 的终态 observation；
- 明确提示模型上一 Run 未完成，需以当前用户指令决定继续、重试或改目标；
- 保持 Ledger 完整事实与 LLM 可见 Memory 投影分离，继续执行字符预算、安全裁剪和按需 Artifact 读取。

“Ledger 保存多少就代表模型有多少记忆”不够准确。Ledger 是完整事实来源；模型实际获得的是 Memory 层按相关性、
安全边界和上下文预算生成的受控投影。

## 5. Python 到 Java 的心跳未来方向

若 Rich Tool 部署路径包含 Nginx、Gateway 或负载均衡，可让 Python 在没有业务事件的时间段周期写入 SSE 注释帧：

```text
: heartbeat
```

Java Stream Client 应忽略注释帧，只把版本化业务事件交给 Runtime Fact Service。Python 心跳：

- 不占用 Rich Tool 业务 sequence；
- 不生成 upstream eventId；
- 不进入 `runtime_event_ledger`；
- 不投影为 Java `TOOL_PROGRESS`；
- 不转发给前端；
- 不代表 Tool 仍然健康，只代表该时刻传输连接仍可写。

心跳不能替代业务超时。即使一直收到 heartbeat，整个 Tool 仍需有最大执行时间、阶段预算和 Provider timeout，
避免“连接活着但任务永久无结果”。

## 6. 重复提交、Session 并发与恶意请求

### 6.1 网络重试的请求幂等

当前服务端为每个 POST 生成新的 `requestId/runId`，所以相同消息重试会变成两个 Run；Run Ledger 内按 `runId`
建立的幂等不能识别这是同一次用户动作。

未来由前端在一次“发送”动作发生时生成 `clientRequestId`，网络重试复用同一个值：

```text
(userId, sessionId, clientRequestId) -> 唯一 runId
```

- 首次请求创建并 dispatch；
- 相同 key、相同 payload 返回已有 Run，不重复执行；
- 相同 key、不同 payload 作为冲突拒绝；
- 前端禁用重复点击只能改善体验，不能替代后端幂等；
- 更稳健的未来 API 可拆为幂等 `POST /runs` 和可恢复 `GET /runs/{runId}/events`，将创建命令与 SSE 订阅解耦。

### 6.2 同一 Session 的 single-flight

对当前连续对话式 Agent，建议同一个 Session 同一时间只允许一个活动 Run，不同 Session 可以并发：

```text
Session A 已有活动 Run
  -> 新消息返回 409 RUN_ALREADY_ACTIVE
  -> 前端提示先停止或等待当前任务
```

这样避免两个 Run 同时从同一历史快照出发、彼此看不到对方过程，最终让后续 Memory 面对两个并行分支。当前项目
没有必须支持同 Session 并行分支的产品需求，所以拒绝第二个 Run 比引入队列或自动合并更合适。

单实例可先以 `ConcurrentHashMap<sessionId, runId>` 原子 claim；多实例再使用 Redis `SET NX + TTL`、数据库租约
或等价机制。Run 进入任一终态后释放 claim。

若用户恶意使用别人的 `sessionId`，single-flight 和限流都不构成授权。正式多用户版本还必须验证 Session/Run
归属，当前 trusted-local 边界不能被包装成已经具备多租户安全。

### 6.3 限流、线程池保护和熔断的职责

Sentinel、Gateway 限流或 Resilience4j 等机制可以用于：

- 单用户/IP 请求频率限制；
- 全局并发 Run 数和线程池容量保护；
- LLM、Python、搜索 Provider 的超时、熔断和受控降级；
- 资源耗尽时快速拒绝，而不是让请求无限排队。

它们不能替代：

- `clientRequestId` 业务幂等；
- Session single-flight；
- Session/Run 所有权校验；
- Run/Tool/LLM 的合法终态迁移；
- 服务重启后的 Ledger 对账和脏状态收口。

因此限流熔断属于容量与故障隔离，幂等和 single-flight 属于业务一致性。

## 7. Java 服务崩溃后的尽力恢复

### 7.1 能恢复与不能恢复的内容

服务进程崩溃后，以下内存状态不可恢复：

- Java 线程和调用栈；
- `AgentContext`；
- `CompletableFuture/Future`；
- Active Run Registry 和 CancellationToken；
- Runtime Event live session、SSE subscriber 和未发送事件；
- 尚未提交的局部变量、模型响应片段和 observation 拼接结果。

能够恢复的是崩溃前已经事务提交的 Run、LLM、Tool、Rich Progress、Artifact 和专属执行投影。恢复策略不应解析
普通日志或猜测模型当时可能返回什么。

### 7.2 启动对账与终态收口

单实例部署的最低成本方案是在应用启动后执行一次 reconciliation：

```text
扫描上次实例遗留的 RUNNING / CANCELLING Run
  -> Run 标记为 INTERRUPTED
  -> 未终态 Tool 标记为 INTERRUPTED/UNKNOWN
  -> 未终态 LLM 标记为 INTERRUPTED/UNKNOWN
  -> Rich Tool 专属 execution 同步收口
  -> 已完成事实和 Artifact 保持不变
  -> 释放或等待 Session lease 过期
  -> History Replay 显示“服务异常中断，数据可能不完整”
```

多实例下不能把所有 `RUNNING` 都判为失效，因为它们可能属于另一台健康实例。届时需要 `ownerInstanceId + leaseUntil`
或等价运行租约；只有租约过期且实例无心跳的 Run 才能收口。

不建议服务重启后自动继续旧 Run。外部模型、Python Tool 或副作用的真实状态可能无法确认；更稳妥的是把旧 Run
标记为 `INTERRUPTED`，让用户发起新 Run，再通过 Ledger Memory 续接。

### 7.3 无法完全消除的事实空窗

如果崩溃发生在“外部副作用已发生、Ledger 尚未提交”之间，系统不能凭空确认结果。例如 Python 已写出文件，
Java 尚未登记 Artifact。对重要副作用只能通过以下方式缩小风险：

- 请求和外部操作使用稳定幂等键；
- 文件采用临时写入和原子发布；
- 外部系统支持按业务 ID 查询结果；
- 重启后执行受控 reconciliation；
- 无法确认时记录 `UNKNOWN`，不伪装成成功，也不盲目重复执行。

## 8. 建议的未来实施顺序（非当前承诺）

若未来真正立项，可按较小步推进：

1. 先统一 Run/LLM/Tool 的状态机和条件终态更新，补齐 `CANCELLED/INTERRUPTED` 的 Live、Replay、Memory 契约；
2. 增加 `clientRequestId` 幂等和 Session single-flight，先阻止重复执行与记忆分叉；
3. 增加 Active Run Registry、Cancel API 和 Java ReAct 检查点；
4. 为并发 Tool、LLM Client 和各 Rich Tool 增加 CancelHandle 与跨进程协作取消；
5. 增加应用启动 reconciliation，收口遗留 `RUNNING` 状态；
6. 根据真实部署链路决定是否补 Python SSE heartbeat、Redis lease、限流、熔断和多实例路由。

不应一开始就引入 MQ、工作流 checkpoint、分布式调度中心或全量外部对账。当前产品只需要“明确停止、事实保留、
新 Run 自然续接”和基本运行一致性。

## 9. 未来验收重点

真正实现时至少验证：

- 同一 `clientRequestId` 重试只创建一个 Run；
- 同一 Session 活动 Run 未终止时第二条消息被受控拒绝；
- 不同 Session 仍可并发；
- 用户停止发生在 ReAct 轮次之间、LLM 阻塞期、并发 Tool 期和 Rich Tool 期时均能收口；
- 已完成 Tool/Artifact 不回滚，未完成调用不会永久留在 `RUNNING`；
- 取消与正常完成并发竞争时只有一个终态；
- SSE 断开不取消 Run，显式 Cancel API 才取消；
- 取消后 History Replay 与 Live 使用同一终态事实；
- 用户输入“继续”会创建新 Run，并能读到上一取消 Run 的任务、已完成事实、产物和未完成说明；
- Java 在 Progress 落库后、SSE 发布前崩溃，重启后 Replay 仍能恢复该事实；
- Java 在 Run/Tool 执行中崩溃，启动 reconciliation 能将遗留状态标为 `INTERRUPTED`；
- Python/Java 心跳不会进入业务 Ledger、sequence、Replay 或前端 UI；
- Provider 不支持真正取消时，迟到结果不会污染已取消 Run。

## 10. 面试表达参考

### 10.1 如何实现用户停止 Agent 任务

> 当前项目还没有用户主动停止协议。未来不会做线程挂起和同 Run 断点恢复，而是按 runId 增加独立 Cancel API、
> Active Run Registry 和协作式 CancellationToken。取消信号在 ReAct、LLM、并发 Tool 和 Python Rich Tool 的
> 边界检查；已经提交的 Ledger 与 Artifact 不回滚，未结束调用收口为 CANCELLED。用户之后说“继续”会创建新
> Run，通过同 Session 的 Ledger Memory 理解之前做到哪里并重新规划。

### 10.2 如何取消正在生成的 LLM

> 如果 SDK 或 HTTP Client 提供可取消句柄，就在 RunControl 中登记并在停止时关闭请求或响应流；不支持取消时，
> 系统先停止后续编排，等调用返回后根据 token 丢弃迟到结果。未完成正文不作为成功事实保存，但 LLM Invocation
> 本身应以 CANCELLED 留痕。客户端取消能保证本系统快速响应，不能绝对保证 Provider 已停止推理或不计费。

### 10.3 心跳有什么作用

> SSE 心跳是传输保活，不是业务进度。它在长时间没有 LLM/Tool 事件时定期写注释帧，降低代理按空闲连接关闭
> SSE 的概率，并帮助服务端发现写入失败的 subscriber。死连接只清理订阅，不能等同于用户停止任务；停止必须
> 通过独立控制接口。

### 10.4 如何防止重复提交和同 Session 记忆紊乱

> 网络重试通过前端生成并复用 clientRequestId，由后端幂等映射到唯一 runId；同一 Session 使用 single-flight，
> 活动 Run 未终止时拒绝第二个 Run，不同 Session 仍可并发。限流和 Sentinel 负责容量保护，不能代替业务幂等、
> Session 顺序和所有权校验。

### 10.5 服务崩溃后如何恢复

> 不恢复 Java 调用栈，也不盲目自动重跑。Rich Progress 已提交事实可从 Ledger Replay；应用重启后扫描上次实例
> 遗留的 RUNNING 调用，将 Run、Tool 和 LLM 收口为 INTERRUPTED，保留已完成事实和 Artifact。用户后续创建新
> Run，由 Ledger Memory 续接。对于外部副作用发生但 Ledger 未提交的空窗，只能依靠幂等键、原子发布和对账，
> 无法确认时明确标记 UNKNOWN。

## 11. 状态清单

### 已验证的当前事实

- Java 到前端已有单 Run Runtime Event SSE、心跳、订阅清理和非主动断线后的 History 回补；
- Rich Tool 已有持久化 Progress、稳定事件身份、Live/Replay 投影和先持久化后发布；
- Tool 已有预创建 RUNNING Invocation 和同轮有界并发，下一轮 observation 按模型调用顺序确定性收敛；
- Ledger Memory 已能按 Session 读取历史 Run、LLM、Tool 和 Artifact，并执行上下文预算。

### 属于未来优化但尚未实现

- 显式 Run 取消、LLM/Tool/Python 协作式取消和 `CANCELLED` 全链状态；
- 请求幂等、Session single-flight、进程崩溃 reconciliation；
- Python SSE heartbeat、正式多用户授权、多实例 lease 和取消路由；
- 面向“继续”体验的取消摘要、原始任务和最后有效 Rich 阶段 Memory 投影。

### 本记录不主张实施的高成本能力

- 同一个 Run 的精确暂停/恢复；
- 保存线程、调用栈、模型 token 位置或 Python 节点现场；
- 为当前需求引入复杂 MQ/DAG/checkpoint 调度平台；
- 对所有外部 Provider 承诺强制终止、零额外计算或零计费；
- 自动回滚已经发生的外部副作用和已登记 Artifact。

### 已有机制不得重复包装为新能力

- 当前前端 `AbortController` 只是订阅读取取消，不是 Run 取消；
- 当前 Java SSE heartbeat 已有实际网络保活作用，不是普通日志打印；
- 当前 Runtime `synchronized publish(...)` 已解决同 Run Live 事件发布竞争，但没有解决 Tool 业务资源冲突；
- 当前 Ledger 幂等已覆盖各自稳定事实的一部分重复写入，但不能替代入口 `clientRequestId` 幂等。
