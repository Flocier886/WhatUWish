## ADDED Requirements

### Requirement: 版本化运行事件 envelope
系统 MUST 将面向展示消费者的正式运行输出构造为 Runtime Event v1。每个事件 MUST 包含固定的 `schemaVersion=v1`、`eventId`、正整数 `sequence`、`eventType`、发生时间、`sessionId`、`runId`、`requestId`、`agentId` 和按事件类型约束的 payload。

#### Scenario: 生成具有关联信息的工具结果事件
- **WHEN** 一个工具调用事实已成功记录到 ledger
- **THEN** 系统生成的 `TOOL_RESULT` 事件包含该工具调用所属 Run 的所有固定关联字段、唯一 eventId 和正整数 sequence

### Requirement: 基于事实成功落账发布
系统 MUST 仅在 Run、LLM、Tool 和 Artifact 的正式 ledger 事实成功写入后发布对应 Runtime Event；展示发布失败 MUST 不影响 ledger 写入或 Agent 主执行。

#### Scenario: 工具事实写入成功但订阅发送失败
- **WHEN** Tool invocation ledger 已成功保存且一个订阅发送 Runtime Event 失败
- **THEN** 系统保留该 tool ledger 事实并继续 Agent 执行，同时关闭失败订阅而不向调用方抛出发送异常

### Requirement: 受控且高信息密度的 payload
系统 MUST 为每个事件类型使用显式 payload 映射。LLM 事件 MUST 提供可展示文本与 invocation 标识；工具事件 MUST 提供工具名、执行状态、参数摘要、可用于理解 Agent 行为的 observation、错误信息和关联标识；系统 MUST 不直接序列化遗留展示 DTO、运行时结果对象或自由 Map。

#### Scenario: 发布失败工具结果
- **WHEN** 一个工具调用以失败状态记录
- **THEN** 系统发布的 `TOOL_RESULT` 包含失败状态、toolInvocationId、工具名、非空 observation 和可用的错误码或错误说明

### Requirement: 安全 artifact 投影
系统 MUST 在 artifact 已成功记录后发布 `ARTIFACT_CREATED`，且 payload 只包含 artifact 标识、稳定引用、名称、类型、MIME、大小、摘要、可见性和源工具调用标识。payload MUST NOT 包含正文、路径、storageRef、storageKey、下载 URL 或预览 URL。

#### Scenario: 发布带存储细节的 artifact
- **WHEN** Artifact ledger 中存在 storageRef、storageKey 和下载 URL
- **THEN** `ARTIFACT_CREATED` 事件仍只包含允许的安全展示字段且不暴露这些存储细节

### Requirement: Run 内顺序和终态保护
系统 MUST 在同一个 runId 内生成从 1 开始、无重复且单调递增的 sequence。每个 Run MUST 最多产生一个终态事件；在终态后系统 MUST 不发布过程业务事件。

#### Scenario: 并发发布同一 Run 的事件
- **WHEN** 同一 Run 的多个已落账事实在并发路径触发发布
- **THEN** 消费者收到的事件 sequence 无重复且按 sequence 排序后形成单调事件序列

#### Scenario: Run 已经完成后收到延迟过程事件
- **WHEN** Run 已发布 `RUN_COMPLETED` 或 `RUN_FAILED`
- **THEN** 系统忽略后续非终态运行事件并保持原终态不变

### Requirement: legacy 输出兼容
系统 MUST 保持旧 Printer、AgentSessionStream 和 `/api/v1/agent/auto_agent` 的既有输出语义。Runtime Event v1 MUST 独立从正式运行事实派生，MUST NOT 将 legacy 最终消息双向桥接为新的终态事件或触发重复执行。

#### Scenario: 同时存在旧消费者与新订阅
- **WHEN** 旧输出接口和 Runtime Event v1 订阅同时被使用
- **THEN** 旧消费者仍接收旧格式，新订阅接收 v1 格式，且同一个 Agent 请求只执行一次
