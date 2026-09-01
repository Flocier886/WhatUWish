## ADDED Requirements

### Requirement: 系统维护 DeepSearch 专属执行记录
系统 SHALL 新增 `deep_search_execution`，并与一个 `tool_invocation_ledger` 建立一对一关系。该记录 MUST 保存 DeepSearch 稳定领域语义：查询、研究模式、执行状态、终态摘要、报告 artifact 引用、受控错误码/错误信息、最后已消费 `sequence`、最后已消费上游事件身份、协议版本、开始/结束/更新时间和并发控制版本。

该专属表 MUST 不存储网页全文、完整报告、完整证据、完整 prompt、原始模型响应、原始 SSE 包或 Rich Tool 前端专属展示 JSON。所有新表、字段、索引和外键的 DDL MUST 提供中文 `COMMENT`。

#### Scenario: DeepSearch 调用开始
- **WHEN** Java 为一次 `deep_search_tool` 调用预创建通用工具调用总账并开始专属执行
- **THEN** 系统 MUST 创建一条与该工具调用唯一关联的 `deep_search_execution` 记录，并保存查询、研究模式、运行中状态和开始时间

#### Scenario: 已存在相同调用的专属记录
- **WHEN** 系统再次尝试为同一个 `tool_invocation_id` 创建 DeepSearch 执行记录
- **THEN** 系统 MUST 通过一对一约束拒绝重复专属执行记录

### Requirement: Java 通过 DeepSearch 专属 SSE 适配层消费 Python 事件
Java MUST 在 `DeepSearchTool` 及其专属 HTTP/SSE client、mapper 边界内消费 Python DeepSearch SSE，且 MUST 验证 `schemaVersion`、`eventId`、`executionId`、正整数 `sequence`、允许的 `phase`/`status`、`occurredAt`、摘要长度与受控 `data` 白名单。

通用 `PythonToolAdapter`、`DefaultToolRunner` 和 `DefaultToolReplayProjector` MUST 不包含 DeepSearch 阶段事件的专属分支。Python MUST 不直接生成 Java 的 ledger 记录、`llmObservation` 或前端 DTO。

#### Scenario: 映射合格的 Python 阶段事件
- **WHEN** Java 收到符合支持版本和字段约束的 DeepSearch Python SSE 事件
- **THEN** 专属 mapper MUST 将它归一化为内部 DeepSearch 运行事实命令
- **THEN** 通用工具适配器和默认 replay projector MUST 不承担该映射

#### Scenario: 收到不兼容协议版本或非法字段
- **WHEN** Java 收到未知 `schemaVersion`、缺少关联标识、非法序号、未知阶段/状态或超出白名单的数据
- **THEN** 系统 MUST 不透传原始事件载荷
- **THEN** 系统 MUST 以受控协议失败结束或收口该 DeepSearch 执行

### Requirement: DeepSearch 阶段事实与专属执行状态在同一提交单元中更新
对于每个已通过专属 mapper 校验且非重复的 Python 事件，系统 MUST 在同一数据库事务中追加 `runtime_event_ledger` 事实并更新其 `deep_search_execution` 的当前状态、`last_sequence`、`last_event_id`、更新时间和适用的终态字段。

系统 MUST 将追加事件事实作为运行过程的权威来源；`deep_search_execution` 仅为当前/终态领域投影。系统不得以 `stages_json` 或等价覆盖式 JSON 作为动态执行事实的权威来源。

#### Scenario: 处理普通进度事件
- **WHEN** DeepSearch 收到一个连续且非重复的进度事件
- **THEN** 系统 MUST 在同一事务中追加运行事实并推进专属执行记录的最后消费位置和当前状态

#### Scenario: 处理终态事件
- **WHEN** DeepSearch 收到合法的完成、部分完成或失败终态事件
- **THEN** 系统 MUST 在同一事务中保存该终态事实并更新专属执行记录的终态状态、结束时间和受控终态信息

### Requirement: DeepSearch artifact 先登记再关联阶段事实
当 Python 事件包含 DeepSearch artifact 描述符时，Java MUST 使用既有 `artifact_ledger` 登记/去重和关联能力验证并登记 artifact，再在同一提交单元中把 artifact 身份关联至运行事件事实和适用的 `deep_search_execution.report_artifact_id`。

artifact 登记、事实追加或执行投影更新任一失败时，系统 MUST 不发布对应成功 Runtime SSE。系统 MUST 不为 DeepSearch 建立平行 artifact 元数据表。

#### Scenario: 收到合法的 artifact_created 事件
- **WHEN** DeepSearch Python SSE 声明一个满足现有 artifact 登记约定的已发布 artifact
- **THEN** Java MUST 先确保该 artifact 已在 `artifact_ledger` 中登记
- **THEN** Java MUST 将其关联至该阶段事实和适用的 DeepSearch 执行记录，再在提交后发布 Runtime SSE

#### Scenario: artifact 描述符无法登记
- **WHEN** `artifact_created` 事件的 artifact 描述符校验或登记失败
- **THEN** 系统 MUST 不把该事件作为成功 artifact 事实发布
- **THEN** 系统 MUST 以受控失败收口，不泄露存储路径或原始描述符内容

### Requirement: DeepSearch 仅在终态向 ReAct 提供受控 observation
系统 MUST 不把 DeepSearch 中间 progress、阶段事件、网页全文、完整报告或完整证据注入 ReAct 的 TOOL message、`lastObservation` 或其他默认 LLM 上下文。系统 SHALL 在终态仅生成一次与该工具调用绑定的受控 `llmObservation`，并写入通用工具调用总账的既有 observation 字段。

成功或可推进的部分成功 observation MUST 包含受控研究结论摘要、已验证来源/证据的可用统计、限制说明以及使用 `artifact_read` 读取已登记 artifact 的明确指引。受控失败 observation MUST 提供可行动的失败类别，同时不得泄露原始事件或敏感内容。

#### Scenario: DeepSearch 研究完成并产生报告 artifact
- **WHEN** DeepSearch 以完成或可推进的部分完成终态结束，并已关联报告 artifact
- **THEN** 系统 MUST 为该调用生成一次简洁的最终 `llmObservation`
- **THEN** 该 observation MUST 指明结论、限制和通过 `artifact_read` 读取 artifact 的方式，而不内嵌报告正文

#### Scenario: 同一 ReAct step 调用多个工具
- **WHEN** 一个 ReAct step 中顺序执行多个工具调用且其中包含 DeepSearch
- **THEN** DeepSearch 的最终 observation MUST 仅归属其自身 `tool_invocation_id`
- **THEN** 中间 progress MUST 不覆盖其他工具调用的 observation

### Requirement: 本变更保持 DeepSearch 运行事实与展示实现分阶段交付
系统 MUST 将本变更的产物限制在 Java 运行事实持久化、专属执行记录、受控 Runtime SSE 发布和终态 observation 收口。DeepSearch 专属 Replay projector/DTO、前端页面、前端状态模型、artifact 预览或下载 API MUST 不在本变更中实现。

#### Scenario: 后续消费者需要 DeepSearch 过程展示
- **WHEN** 后续版本需要构建 DeepSearch 专属 Replay 或前端实时页面
- **THEN** 该版本 MUST 从已持久化的运行事件事实和专属执行记录构建版本化展示投影
- **THEN** 该版本 MUST 不依赖解析 `tool_invocation_ledger` 的终态 JSON 或内存日志恢复过程

