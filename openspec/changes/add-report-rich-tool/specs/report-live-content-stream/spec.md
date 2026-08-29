## ADDED Requirements

### Requirement: Report 稳定阶段先持久化后发布
系统 SHALL 将 `inputs_resolved`、`generation_started`、`artifact_created`、`completed`、`failed` 等 Report 稳定阶段作为 Rich Progress 事实，经 `RichRuntimeProgressRecordingService` 按上游稳定事件 ID 和调用内连续序号持久化后发布 `TOOL_PROGRESS`。

#### Scenario: Report 稳定阶段到达
- **WHEN** Python Report 服务发送合法且未重复的稳定阶段事件
- **THEN** Java 必须先追加 `runtime_event_ledger` 再于事务提交后向 Live SSE 发布同一稳定事实身份的 `TOOL_PROGRESS`

#### Scenario: Report 阶段重复或顺序冲突
- **WHEN** Java 收到重复上游事件、重复序号或不连续的稳定阶段序号
- **THEN** 系统必须按 Rich Runtime 的幂等与冲突规则受控处理，不得重复写入事实或重复发布 Live 事件

### Requirement: 报告正文增量仅用于当前 Live Run
系统 SHALL 使用独立的 `REPORT_CONTENT_DELTA` Runtime Event 投影版本化 `report.content_delta.v1` 增量文本。该事件必须关联工具调用、输出格式和单调 chunk 序号，并受单帧、发送频率和客户端累计大小预算约束。

#### Scenario: 在线生成报告时接收正文增量
- **WHEN** Python 在 `generation_started` 后发送合法报告文本增量且当前 Run 存在 Live SSE 订阅
- **THEN** Java 必须向该 Live Run 发布 `REPORT_CONTENT_DELTA`，前端必须以非执行文本实时展示草稿内容

#### Scenario: 正文增量高频到达
- **WHEN** 上游模型以高频 token 或小文本块发送增量
- **THEN** Python 或 Java 必须按受控聚合策略发送有限频率的 delta，且不得为每个 token 写入 `runtime_event_ledger`、`tool_invocation_ledger`、`report_execution` 或 Artifact 之外的正文存储

### Requirement: 断线与历史回放不伪造正文恢复
系统 SHALL 将 Report 正文 delta 视为非耐久 Live 数据。Live 连接断开或用户进入 History Replay 时，系统必须恢复已提交的稳定阶段、终态工具结果和正式 Artifact，但不得声称恢复了中断前的增量文本。

#### Scenario: 生成期间 SSE 断线
- **WHEN** 浏览器在 Report 生成过程中失去 Live SSE 连接
- **THEN** 前端必须按既有 Run Replay 行为回补已提交事实，并将最终正文读取入口指向正式 Artifact

#### Scenario: 查看历史 Report Run
- **WHEN** 用户打开已完成 Report 的 History Replay
- **THEN** 前端必须展示可回放阶段和 Artifact 文件卡，不得展示不存在的 token 历史或将普通 Tool Result 误作报告正文

### Requirement: Live delta 不泄露内部字段且不执行 HTML
系统 SHALL 禁止在 `REPORT_CONTENT_DELTA` 中出现 Artifact locator、文件路径、模型凭证、原始请求或原始上游响应。HTML 和 HTML Slides 的生成中 delta 必须作为纯文本草稿展示。

#### Scenario: HTML 报告生成中
- **WHEN** 当前 Report 输出类型为 `html` 或 `ppt`
- **THEN** 前端必须把 Live delta 当作文本显示，不得使用 DOM 注入、iframe `srcDoc` 或脚本执行方式展示未完成内容

