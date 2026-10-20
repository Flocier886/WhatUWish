## ADDED Requirements

### Requirement: 主 ReAct 提供按需旧会话检索工具

系统 MUST 在启用主 ReAct 工作记忆时提供 `session_search`，由参数推断 discovery、scroll、read、browse 四种调用方式。工具 MUST 查询已持久化的主作用域工作记忆，而非 RAG、Ledger、Artifact 或压缩审计快照；默认跨会话范围为本地已登记会话。

#### Scenario: 按关键词发现旧记忆
- **WHEN** Agent 调用 `session_search` 并提供 `query`，且未提供消息锚点
- **THEN** 工具返回匹配会话的限量摘要、`session_id`、`match_message_id`、命中角色和片段，供下一次滚动阅读使用；压缩前 INVALID 消息仍可命中

#### Scenario: 浏览近期会话
- **WHEN** Agent 不提供 `query`、`session_id` 和 `around_message_id`
- **THEN** 工具返回近期且确有主工作记忆的本地会话及其受限元信息，不返回整段消息正文

### Requirement: 按消息锚点阅读历史上下文

系统 MUST 支持 `session_id + around_message_id` 按顺序读取锚点前后各最多 `window` 条可见消息，也 MUST 支持仅提供 `session_id` 阅读会话。READ 对不超过 30 条的可见消息 MUST 返回全部；更多时返回前 20 条与后 10 条，标记截断并允许用消息 ID 继续滚动。显式会话和锚点 MUST 属于本地已登记的同一主会话。

#### Scenario: 从搜索命中滚动阅读
- **WHEN** Agent 使用 discovery 返回的 `session_id` 和 `match_message_id` 调用 scroll
- **THEN** 工具返回有序消息、锚点标识、前后实际数量及继续滚动所需消息 ID

#### Scenario: 阅读中等长度会话
- **WHEN** 已登记会话有 21 至 30 条可见历史消息，Agent 仅提供 `session_id`
- **THEN** 工具返回全部可见消息且 `truncated=false`，不漏掉第 21 条及后续消息

### Requirement: 历史检索受限且结果可供模型决策

系统 MUST 默认只展示 USER/ASSISTANT，允许明确选择 TOOL；MUST 隐藏压缩摘要并限制命中片段和单条正文长度。工具 observation MUST 包含实际结果与必要定位 ID，失败 MUST 返回明确错误。`limit`/`window` 非正数、无效参数组合、隐藏角色锚点和不存在会话 MUST 被拒绝。

#### Scenario: 检索旧工具观察
- **WHEN** Agent 显式指定包含 TOOL 的 `role_filter` 并查询该角色消息
- **THEN** 工具返回受限 TOOL 消息内容及定位信息；未指定 TOOL 时不在默认结果中展示它

#### Scenario: 参数错误与不存在锚点
- **WHEN** Agent 同时提供互斥的 `query` 和 `around_message_id`，或给出不属于指定会话的消息 ID
- **THEN** 工具返回可理解的失败 observation，不把失败伪装为零命中

### Requirement: 全文检索可回退且不改变记忆生命周期

系统 MUST 优先复用现有 ngram FULLTEXT 索引；全文 SQL 执行异常时 MUST 回退到有界扫描。检索 MUST 为只读操作，不能修改 READY/BUILDING/INVALID 状态、工作记忆写入时机或现有 Ledger/Artifact/Runtime Event 与前端回放合同。

#### Scenario: FULLTEXT 不可用
- **WHEN** FULLTEXT 查询因索引或数据库能力异常失败而扫描查询可用
- **THEN** 工具仍返回符合查询词的消息锚点，并标记回退检索来源

#### Scenario: 查询压缩前历史
- **WHEN** 旧轮次已被压缩标记为 INVALID 且不再装载进当前模型上下文
- **THEN** `session_search` 仍能发现并读取旧消息；检索结束后数据库轮次状态不变
