## ADDED Requirements

### Requirement: A Run SHALL serialize Live Runtime Event publication across concurrent facts
当同一 Run 的多个工具并发提交事实时，Runtime Event 发布器 SHALL 在单个 Run 范围内串行执行身份校验、终态校验、
事实去重、sequence 分配和 SSE subscriber 广播。不同 Run SHALL 保持相互独立，已持久化的 Ledger / Artifact / Rich
Progress 事实 SHALL NOT 因展示发送失败被回滚或改写。

#### Scenario: Two tool terminal facts commit concurrently
- **WHEN** 同一 Run 的两个工具几乎同时发布终态 Runtime Event
- **THEN** subscriber 接收的事件 sequence 连续、单调且与实际广播顺序一致，不出现同一 SSE 流并发写入导致的乱序帧

#### Scenario: Rich progress interleaves with a normal tool result
- **WHEN** 一个 Rich Tool 正在发布已提交的过程事实，另一个普通 Tool 同时发布终态
- **THEN** 两类事件均保留各自 toolInvocationId 并按单 Run sequence 交付，且不会覆盖或伪造对方的事实

### Requirement: Tool lifecycle projections SHALL expose stable dispatch order
`TOOL_STARTED` 与 `TOOL_RESULT` payload SHALL 可选携带同一父 LLM Tool Call 批次内的 `dispatchOrder`。新 Live 与
Replay 投影 SHALL 从持久化 Tool Invocation 映射此值；缺少该历史字段的消费者 SHALL 保持兼容处理。

#### Scenario: Concurrently completed calls have fixed dispatch order
- **WHEN** 同一父 LLM 的两个 Tool Invocation 以与模型返回顺序不同的时间完成
- **THEN** 两者的开始和终态投影携带各自固定 dispatchOrder，消费者无需根据时间文本猜测逻辑顺序

#### Scenario: Historical invocation predates dispatch order
- **WHEN** 消费者读取一条没有 dispatchOrder 的历史工具事件
- **THEN** 协议解析保持成功，并允许消费者使用既有稳定 sequence 规则回退排序
