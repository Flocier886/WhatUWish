# ReAct 同轮工具并发执行交接

> 当前状态：2026-09-01，OpenSpec `parallelize-independent-react-tool-calls` 的实现与定向回归已完成；真实 HTTP/SSE/Replay 冒烟须待并行进行中的 MCP 启动期改造稳定后补做。未经用户明确批准，不得提交、推送或归档。

## 已验证的完成事实

- `ToolRunner` 已支持 `prepare -> execute`，旧 `run(...)` 保留为兼容入口。普通 Tool 在预备阶段创建 RUNNING Invocation，执行阶段完成业务、Artifact 登记和终态落账。
- DeepSearch、Report、图片生成 Rich Tool 已接收 Runner 预备的同一 Invocation；worker 不再第二次创建 Tool Invocation。
- ReAct 已按模型 Tool Call 原顺序预备调用，再使用专用 `ReActToolBatchExecutor`（最大并发 3）执行，并在全部完成后才按原顺序写入 Tool result、TOOL memory、observation 与 trace。
- `TOOL_STARTED` / `TOOL_RESULT` 已投影可选 `dispatchOrder`；Replay 条目与前端 operation 同样消费该字段，旧历史缺失时回退首次 sequence。
- 单 Run `RuntimeEventSessionRegistry.Session.publish(...)` 已串行化事实校验、去重、sequence 分配与 subscriber 广播；不同 Run 未新增全局锁。
- `OpenAiChatOptionsFactory.parallelToolCalls(Boolean.FALSE)` 保持不变。
- 离线 Reactor 定向回归实际通过：`ReActAgentToolBatchConcurrencyTest` 2/2、`DefaultToolRunnerLifecycleTest` 5/5、DeepSearch Rich Tool 13/13、Report Rich Tool 6/6、图片生成 Rich Tool 5/5、`RuntimeEventSessionRegistryTest` 5/5，共 Java 36/36；前端 `runtime-operation` / `event-reducer` 19/19。
- `ReActAgentToolBatchConcurrencyTest` 已实际验证：后发调用可先完成但 TOOL memory、lastObservation 和结果集合仍按模型调用顺序收敛；一个 worker 工具异常不会取消同批其他调用，两个成功调用的 Artifact refs 仍按各自 toolCallId 独立保留。
- 上述命令均为离线测试，未执行 `mvn install`、依赖下载、包安装或本次 Java 应用启动。
- 真实 Runtime HTTP/SSE/History Replay 冒烟已完成：`react-runtime` 对本地 Skill 查询成功完成，Run `1bc99c82-c9c1-448b-b754-ffd58722ecad` 的 Live SSE 连续输出 `1..12`，`TOOL_STARTED` / `TOOL_RESULT` 共享同一 `toolInvocationId`、`toolCallId` 与 `dispatchOrder=0`；按该 Run 查询 History Replay 后，同一调用身份和 dispatchOrder 均可由 Ledger 重建。

## 尚待补验的运行环境事项

- 用户要求补做一次真实 Runtime HTTP/SSE/History Replay 冒烟。该验收需要完整 Java 应用先稳定监听 `8091`，再通过真实 Runtime API 验证 `TOOL_STARTED` / `TOOL_RESULT` 的 `dispatchOrder`、SSE sequence 与 History Replay。当前另一个窗口正在改造 MCP 板块，原先启动尝试被 MCP 启动期外部连接超时阻断；这不是本次并发调度代码失败，也不能在 MCP 改动过程中作为负面验收结论。
- Python Rich Tool 服务当前仍由既有环境监听 `18081`。待 MCP 窗口完成、Java 启动面稳定后，优先执行一次低成本真实请求；模型是否自然返回同轮多个 Tool Call 不可控，因此“同轮并发”仍以已通过的确定性 ReAct 回归作为主证据，真实请求用于验证协议与回放未回归。

## 范围外问题

- 同一 Run、同一 scope 的 DeepSearch single-flight / claim 是 DeepSearch 自身的并发语义，不能在公共 ReAct 调度器按工具名特判；如真实模型产生重复同 scope 调研调用，应单独立项。
- 是否将 provider 的 `parallelToolCalls` 从 `false` 打开，取决于模型提供方真实返回多 Tool Call 的稳定性与用户验收，不属于本阶段自动变更。
- 本阶段不引入 DAG、PlanExecute、跨轮并发、取消协议、MQ 或新的账本表。
- 本次真实回放的 `dataIncomplete=true` 已定位为既有通用 Replay 语义：普通已完成 Run 没有 `CompletedReplayEntry` 时，`RuntimeReplayEventMapper.completedFallback(...)` 会合成 `RUN_COMPLETED` 并明确标记数据不完整。该 Run 的 Tool Invocation、终态 observation 与 dispatchOrder 均完整；该标记反映终态展示事件不是独立持久化事实，不是本次并发执行造成的数据丢失。是否调整该产品语义应独立立项，不能在本次并发变更中顺手修改。

## 已修复且不应重复挂账的中间故障

- PowerShell 未引号传递 surefire 属性时会把 Maven 参数解析为非法 lifecycle phase；已通过引号修正，Case 定向测试已实际执行。
- 直接以 app 子模块运行 surefire 在离线模式下无法解析未安装的内部模块 POM；该命令未修改源码、未下载依赖，不是代码失败。完整 Reactor 测试应通过 IDEA 或允许完整执行窗口完成。
- Java 应用首次真实启动时卡在 `McpRuntimeRegistry` 的启动期外部 MCP 初始化；已停止该次启动的 Java 进程，未修改 MCP 配置或代码。随后另一窗口完成 MCP 板块与数据库配置后，重新离线打包并成功启动 `8091`，真实服务验收已通过。
