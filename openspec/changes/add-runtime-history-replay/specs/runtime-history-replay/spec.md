## ADDED Requirements

### Requirement: 本地单用户 Session 隔离与历史列表
系统 MUST 在本地单用户模式下按精确 `sessionId` 维护会话边界。每个新建对话窗口 MUST 使用新的 sessionId；一个 Session 的历史查询 MUST 只包含该 sessionId 所属的 Run，且最近会话列表 MUST 仅返回已经持久化的 Session 摘要，不得将多个 Session 合并为一个会话。

#### Scenario: 两个新窗口分别产生 Run
- **WHEN** 客户端以两个不同的 sessionId 分别启动 Run 并且两次 Run 均被 ledger 记录
- **THEN** 查询任一 session 详情时只返回其自身的 Run，另一个 session 的 Run 不会出现在结果中

#### Scenario: 空的新窗口尚未运行
- **WHEN** 客户端创建新的 UUID sessionId 但尚未提交任何 Run
- **THEN** 后端最近会话列表不伪造持久化记录，客户端仍可保留该 UUID 并在首次 Run 时原样提交

### Requirement: Run 级任务文本事实
系统 MUST 将每次 Run 启动时的原始任务文本持久化在该 Run 自身的受控事实中，并在 Run 完成时保留它。历史 Run 摘要 MUST 优先使用该事实；系统 MUST NOT 使用同一 Session 的 latestQueryText 反向推测其他 Run 的任务。旧记录缺失该事实时 MUST 标记数据不完整。

#### Scenario: 同一 Session 连续提交两个不同问题
- **WHEN** 用户在同一个 Session 先后启动两个任务文本不同的 Run
- **THEN** 历史详情中两个 Run 各自返回启动时的任务文本，而不是都显示 Session 的最新问题

#### Scenario: 查询旧的缺失任务文本 Run
- **WHEN** 一个旧 Run 没有保存任务文本
- **THEN** 系统返回该 Run 的其他可用历史事实并标记数据不完整，不以 Session 最新问题填充它

### Requirement: 只读 Runtime 历史查询 API
系统 MUST 在 `/api/v1/runtime-events` 提供最近 Session、Session 详情和单 Run 详情的只读 HTTP 查询。Session 详情 MUST 返回 Session 摘要、其 Run 摘要和每个 Run 的 Runtime Event v1 历史事件；单 Run 详情 MUST 只返回指定 Run 的摘要和事件。不存在的资源 MUST 返回明确的未找到结果，查询不得直接暴露 ledger entity。

#### Scenario: 加载已有 Session 的历史
- **WHEN** 客户端请求一个已持久化 sessionId 的详情
- **THEN** 响应包含该 Session 的摘要、按稳定顺序排列的 Run 摘要、每个 Run 的历史 Runtime Event v1 以及 `historical=true` 标识

#### Scenario: 查询不存在的 Run
- **WHEN** 客户端请求不存在的 runId
- **THEN** 系统返回未找到结果且不返回其他 Session 或 Run 的事实

### Requirement: 历史事实映射为 Runtime Event v1
系统 MUST 使用后端展示装配器将已持久化 Replay 事实重建为强类型回放时间线，再映射为完整的 Runtime Event v1。每个历史事件 MUST 包含 `schemaVersion=v1`、稳定 eventId、正整数 sequence、发生时间、sessionId、runId、requestId、agentId、eventType 和受控 payload；前端不得理解或解析领域回放时间线。

#### Scenario: 回放包含 LLM 与工具调用的 Run
- **WHEN** 一个已完成 Run 的 ledger 包含 LLM invocation 和关联的 Tool invocation
- **THEN** 历史响应以稳定 Run 内 sequence 返回对应的 `LLM_RESPONSE` 与 `TOOL_RESULT`，并保留 invocation 关联标识和可读 observation

### Requirement: 回放内部时间线具有固定数据形态
系统 MUST 在领域回放重建层中使用与展示形态对应的强类型时间线条目来表达 LLM、工具、artifact 和终态；该内部时间线不属于原始 ledger 事实，也不得作为 HTTP 响应。系统 MUST NOT 以开放 `Map<String, Object>` 作为回放条目的通用 payload，并且 Runtime Event v1 映射 MUST 不依赖字符串键读取回放内容。

#### Scenario: 工具回放字段发生演进
- **WHEN** 后端需要为通用工具回放增加或调整一个展示字段
- **THEN** 字段在对应的强类型工具回放条目中显式声明，并由编译器约束投影器和 Runtime Event v1 映射器；前端仍只接收稳定的 Runtime Event v1 协议

### Requirement: 单一历史终态与可读结论兜底
系统 MUST 让一个历史 Run 最多拥有一个 Runtime Event v1 终态。失败 Run MUST 以 `RUN_FAILED` 结束且不得同时产生 `RUN_COMPLETED`；成功或非失败但缺少显式结果事件的 Run MUST 从 ledger summary 生成一个 `RUN_COMPLETED` 结论兜底。

#### Scenario: 失败 Run 同时带有错误和 summary
- **WHEN** 一个 Run 的 ledger 状态为 FAILED，且 replay 事实同时存在失败信息与最终 summary
- **THEN** 历史事件只产生 `RUN_FAILED` 作为终态，不将该 Run 标记为完成

#### Scenario: 成功 Run 缺少最终 LLM 结果
- **WHEN** 一个非失败 Run 没有可映射的最终结果事件但 ledger 存在 summary
- **THEN** 系统追加一个 `RUN_COMPLETED` 历史事件，其 summary 来自该 ledger summary

### Requirement: 安全 artifact 历史展示投影
系统 MUST 将可见 artifact 映射为 `ARTIFACT_CREATED` 历史事件，并且 payload 只能包含 `artifactId`、`reference`、`name`、`artifactType`、`mimeType`、`size`、`summary`、`visibility` 和 `sourceToolInvocationId`。系统 MUST NOT 在历史 API 返回 artifact 正文、storageRef、storageKey、本地路径、downloadUrl 或 previewUrl。

#### Scenario: 可见 artifact 具有本地存储引用
- **WHEN** 一个可见 artifact ledger 同时包含 storageRef、storageKey、文件路径和下载地址
- **THEN** 历史响应仍展示安全 artifact 元数据，但不存在上述任何内部存储或 URL 字段

#### Scenario: 可见 artifact 暂无下载能力
- **WHEN** 一个 artifact 的 visibility 为 VISIBLE 但当前系统未提供下载或预览 API
- **THEN** 历史事件仍包含该 artifact 的安全元数据，前端可显示其名称、类型、摘要和来源
