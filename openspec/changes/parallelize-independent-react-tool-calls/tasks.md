## 1. Tool Runner 批次生命周期

- [x] 1.1 在既有 `agent.tool` 边界新增最小已预备调用载体，并扩展 Tool Runner 以支持 prepare / execute 与兼容单调用 `run`。
- [x] 1.2 重构普通 Tool 生命周期，使预备阶段只创建 RUNNING Invocation，执行阶段只完成业务、终态与 Artifact 登记；保持现有失败语义。
- [x] 1.3 重构 Rich Tool Runner 及 DeepSearch、Report、图片生成 Rich Tool，使其复用同一已预备 Invocation，而不在 worker 内重复建立 lifecycle。
- [x] 1.4 补充普通与 Rich Tool 的生命周期定向测试，覆盖开始失败、兼容单调用、唯一 Invocation 与 Artifact 归属。

## 2. ReAct 有界并发与原序收敛

- [x] 2.1 增加可替换的有界 ReAct Tool Batch Executor，默认并发上限为 3；不使用 common pool、心跳 scheduler 或工具名白名单。
- [x] 2.2 将 `ReActAgent.act(...)` 改为主线程 prepare、worker 并发 execute、等待全部完成、主线程按模型原始 Tool Call 顺序收敛 memory、observation、trace 与结果。
- [x] 2.3 增加 ReAct 并发回归，覆盖后发调用先完成、失败调用不中断同批其余调用、原序 TOOL memory/lastObservation 和 Artifact 不串台。

## 3. Live / Replay 与前端稳定展示

- [x] 3.1 在工具开始和终态 Runtime Event payload 中投影可选 dispatchOrder，并保持旧历史 payload 的兼容解析。
- [x] 3.2 串行化 `RuntimeEventSessionRegistry` 单 Run 的事实去重、sequence 分配和 subscriber 广播，补并发发布与 SSE 顺序测试。
- [x] 3.3 在前端 Runtime Event 类型与 Runtime Operation 投影中消费 dispatchOrder；operation 优先按其稳定排列、回退 firstSequence，Rich stage 保持 invocation 内顺序。
- [x] 3.4 补充前端 reducer / operation 测试，覆盖交错 Live 事件、完成顺序与 dispatchOrder 不同、缺失 dispatchOrder 的 Replay 回退。

## 4. 回归与交接

- [x] 4.1 使用既有离线依赖运行受影响 Java 与前端定向回归，不执行 `mvn install`、依赖下载、包安装或服务启动。
- [x] 4.2 更新本次 OpenSpec 任务状态和 Rich Tool 交接文档，分开记录已验证事实、未完成验收、范围外的 DeepSearch single-flight 与 provider 开关决策；未经用户批准不提交、推送或归档。
