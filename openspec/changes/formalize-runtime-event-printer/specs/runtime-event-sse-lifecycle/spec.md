## ADDED Requirements

### Requirement: 标准 SSE 运行事件传输
系统 MUST 通过独立的 SSE 入口传输 Runtime Event v1，并对每个业务事件提供 SSE `id`、固定 `event=runtime-event` 和 JSON `data`。业务事件的 SSE id MUST 等于 Runtime Event 的 eventId。

#### Scenario: 接收 v1 运行事件帧
- **WHEN** 客户端订阅一个正在运行的 Run 的新输出通道
- **THEN** 客户端接收具有 `id`、`event: runtime-event` 和可解析 Runtime Event v1 JSON data 的 SSE 帧

### Requirement: 非业务心跳和连接保活
系统 MUST 对存活但暂时没有业务事件的运行输出连接发送 SSE comment 心跳。心跳 MUST NOT 生成 Runtime Event、占用 sequence、影响业务事件统计或被表现为 Run 状态变化。

#### Scenario: 长时间模型调用
- **WHEN** Run 在心跳周期内没有已落账展示事件
- **THEN** 订阅仍接收 SSE comment 心跳，且下一个业务事件的 sequence 与心跳前连续

### Requirement: 订阅生命周期与 Run 终态分离
系统 MUST 处理 SSE completion、timeout、error 和单次发送异常，并以幂等方式关闭订阅、停止其心跳、释放关联资源。客户端断开 MUST NOT 自动发布 `RUN_FAILED` 或取消 Agent Run。

#### Scenario: 浏览器主动断开
- **WHEN** 客户端主动关闭 SSE 连接而 Agent 仍在运行
- **THEN** 系统释放该订阅并继续 Run 的既有执行策略，且不会仅因断连产生失败终态

#### Scenario: 同一订阅重复关闭通知
- **WHEN** 一个订阅先收到 timeout 后又收到 completion
- **THEN** 系统只执行一次资源清理且不向其他订阅发送错误

### Requirement: 发布故障隔离
系统 MUST 将单个 SSE 订阅的发送或序列化失败隔离在该订阅中。其他订阅和 Agent/ledger 主链路 MUST 继续运行，且系统 MUST 保留足以诊断失败的日志信息。

#### Scenario: 一个慢客户端发送失败
- **WHEN** 一个 Run 有多个 SSE 订阅且其中一个 emitter 发送失败
- **THEN** 失败 emitter 被关闭，其他订阅仍可接收后续事件，Run 的 ledger 状态不受影响
