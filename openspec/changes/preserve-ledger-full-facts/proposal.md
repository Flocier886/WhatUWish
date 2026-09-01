## Why

当前 `llm_invocation_ledger` 与 `tool_invocation_ledger` 将关键输入、输出压缩为约 300 字的摘要，LLM 的完整 messages/response 也没有正式事实载荷。这使 ledger 无法可靠回答一次调用实际看到了什么、返回了什么，并会让后续 memory 提取、历史回放和调试建立在不完整信息上。

Ledger 的职责是完整保存运行事实；LLM context、日志和列表页的预算截断必须是独立的展示或注入行为。因此需要在进入 memory 正式化前完成这项修复。

## What Changes

- 为 LLM 调用账本持久化完整请求消息、完整响应文本、调用参数与运行元数据，并保留现有摘要字段作为受控预览。
- 为工具调用账本持久化完整调用参数、完整执行输出、完整 `llmObservation`、结构化结果、ledger facts、artifact refs 与上下文关联信息，并保留现有摘要字段作为受控预览。
- 为完整事实载荷建立明确的领域模型、数据库字段、MyBatis 映射、仓储转换与查询边界，不再把未约束的 `ext_json` 作为唯一回放来源。
- 保持 idempotency、artifact 语义与当前 ReAct observation 行为不变；本变更不扩大向 LLM 注入的内容，也不把 artifact 文件正文复制到 invocation ledger。
- 新增大 LLM 输入/输出与大工具结果的回归测试，证明原始事实完整保存、查询可读，而摘要仍保持有限长度。

## Capabilities

### New Capabilities

- `ledger-fact-persistence`: 为 LLM 与工具调用保存、读取和回放完整的结构化运行事实，同时将摘要限制在预览职责内。

### Modified Capabilities

- 无。仓库尚未同步可修改的主规格；本次以新增正式规格定义这项运行时能力。

## Impact

- 领域层：LLM/tool invocation ledger 实体、`LedgerRecordingService`、`LedgerQueryService` 与可能的事实载荷对象。
- 基础设施层：PO、MyBatis mapper、MySQL 仓储与内存仓储。
- 数据库：`llm_invocation_ledger`、`tool_invocation_ledger` 增加可容纳完整 JSON/长文本的事实载荷列及迁移 SQL。
- 测试：ledger 单元测试与真实运行时测试的完整事实断言。
- 后续 memory：只能从本能力提供的完整事实读取候选信息；本次不实现 memory 检索或注入策略。
