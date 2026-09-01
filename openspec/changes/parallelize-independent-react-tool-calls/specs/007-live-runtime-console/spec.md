## ADDED Requirements

### Requirement: Runtime operation cards SHALL remain stable for a concurrent tool batch
前端 SHALL 按 `toolInvocationId` 聚合 `TOOL_STARTED`、`TOOL_PROGRESS` 与 `TOOL_RESULT`；同一调用内的 Rich stage
仍按其事件 sequence 排列。若 operation 提供 dispatchOrder，前端 SHALL 优先按该值排列同一 Run 的 operation，
再回退到首次事件 sequence；前端 SHALL NOT 按工具名称或动态 JSON 猜测归属。

#### Scenario: Two operations receive interleaved events
- **WHEN** 同一 Run 内两个工具的 started、progress、artifact 和 result 事件交错到达
- **THEN** 每条进度只更新其 toolInvocationId 对应的 operation，两个操作卡片保持独立且不互相覆盖

#### Scenario: Completion order differs from dispatch order
- **WHEN** dispatchOrder 较后的工具先完成
- **THEN** operation 列表仍按 dispatchOrder 展示，卡片终态则反映各自真实完成状态

#### Scenario: Replay lacks dispatch order
- **WHEN** 历史 Replay 的 operation 没有 dispatchOrder
- **THEN** 前端继续按首次事件 sequence 稳定展示，且不将该兼容情况报告为数据损坏
