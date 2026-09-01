## ADDED Requirements

### Requirement: LLM 调用完整事实持久化
系统 MUST 为每条新记录的 LLM invocation 持久化版本化的完整请求载荷和完整响应载荷。请求载荷 MUST 保留模型实际调用所需的完整消息与调用参数；响应载荷 MUST 保留完整文本、完成原因、usage、provider/model、metadata 及错误事实。系统 MUST 不通过摘要字段或 `ext_json` 替代这些完整载荷。

#### Scenario: 大消息和大响应被完整保存
- **WHEN** 系统记录一条请求消息或响应文本长度超过摘要预览上限的 LLM 调用
- **THEN** 查询到的完整请求和响应载荷 MUST 包含未截断的原始文本、`schemaVersion` 和调用元数据

#### Scenario: LLM 调用失败仍保留完整事实
- **WHEN** LLM 调用返回错误、空文本或非正常完成原因
- **THEN** 系统 MUST 持久化该次请求的完整载荷以及响应中的错误、完成原因和可获得元数据

### Requirement: 工具调用完整事实持久化
系统 MUST 为每条新记录的 tool invocation 持久化版本化的完整请求载荷和完整结果载荷。请求载荷 MUST 包含完整 arguments、metadata、tool call 身份和关联范围；结果载荷 MUST 包含完整 outputText、llmObservation、structuredOutput、ledgerFacts、artifactRefs、attributes、状态、错误与时间事实。

#### Scenario: 大工具输出和 observation 被完整保存
- **WHEN** 工具返回的 outputText、llmObservation 或 structuredOutput 超过摘要预览上限
- **THEN** 查询到的工具结果载荷 MUST 保留完整原始值而不截断

#### Scenario: 工具失败被完整保存
- **WHEN** 工具调用失败并返回错误码、错误信息或恢复提示
- **THEN** 系统 MUST 在完整结果载荷中保存失败事实，并保持工具调用账本状态与结果载荷一致

### Requirement: 摘要与完整事实严格分离
系统 MUST 继续维护有限长度的 request/response 摘要用于列表、日志和预览，但摘要 MUST 不作为完整事实的唯一来源。完整事实载荷 MUST 不使用展示、日志、context 或 memory 的截断策略。

#### Scenario: 摘要被限制但原始事实不受影响
- **WHEN** 记录一条超过摘要长度限制的 LLM 或工具调用
- **THEN** 摘要字段 MAY 被限制为预览长度，且对应完整 payload MUST 保持原始内容完整

#### Scenario: 回放读取完整事实
- **WHEN** 调试、回放或后续 memory 提取查询一条新记录的 invocation ledger
- **THEN** 查询结果 MUST 能提供完整 payload，而不是仅提供摘要或无契约的 ext 字段

### Requirement: 长调用的幂等判定不依赖截断摘要
系统 MUST 不使用被截断的消息或结果摘要作为 LLM invocation 的幂等输入。幂等键 MUST 由稳定调用身份或完整调用载荷的固定长度摘要构成，并满足数据库字段长度约束。

#### Scenario: 仅长文本末尾不同的两次调用分别记录
- **WHEN** 两条同范围 LLM 请求在摘要截断点之前完全相同、但之后的原始消息内容不同，且不存在相同的外部 LLM 调用标识
- **THEN** 系统 MUST 为两条调用生成不同幂等键并分别记录

### Requirement: 历史账本兼容与完整性可见
系统 MUST 兼容新增完整 payload 字段之前写入的 invocation ledger。对于没有完整 payload 的历史记录，系统 MUST 明确表示完整事实不可用，且不得把摘要或 ext 自动声明为完整原文。

#### Scenario: 查询历史摘要记录
- **WHEN** 查询一条迁移前且完整 payload 字段为空的 ledger 记录
- **THEN** 系统 MUST 返回已有摘要和扩展信息，并明确完整事实载荷缺失

#### Scenario: 新旧记录共存
- **WHEN** 数据库同时包含迁移前记录和迁移后新记录
- **THEN** 系统 MUST 能查询两类记录，且新记录的完整 payload MUST 可读取
