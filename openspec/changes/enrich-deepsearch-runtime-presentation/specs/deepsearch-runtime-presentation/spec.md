## ADDED Requirements

### Requirement: DeepSearch 阶段事实提供可渲染来源展示投影
系统 SHALL 为 DeepSearch 的搜索、选源、抓取、证据、artifact 与完成阶段保存版本化 presentation payload。payload MUST 保存公开来源身份和受限摘要等展示事实，且不得保存网页正文、完整报告、完整证据、prompt、原始响应、token、密钥或绝对路径。

#### Scenario: 搜索阶段完成
- **WHEN** Python DeepSearch 得到公开搜索候选来源
- **THEN** 系统 MUST 在对应运行事实中保存限量的子查询和候选来源 `sourceId/title/url/domain/provider/snippet`，并在提交后发布相同 presentation payload

#### Scenario: 抓取阶段完成
- **WHEN** 已选来源抓取完成或失败
- **THEN** 系统 MUST 保存限量来源的公开身份、抓取状态、正文长度、截断标记和受控错误码，且不得保存正文

### Requirement: Runtime 事件与实时发布使用同一展示事实
系统 SHALL 将 Java 映射后的 `presentationKind`、`presentationSchemaVersion` 与 `presentationData` 同时用于 `runtime_event_ledger` 与提交后的 `TOOL_PROGRESS`。前端消费者 MUST 不依据工具名猜测任意 JSON。

#### Scenario: 已提交事件发布
- **WHEN** 一条 DeepSearch 阶段事实成功提交
- **THEN** 系统 MUST 仅在提交后发布与持久化记录语义一致的展示 payload

### Requirement: Java Rich Tool 代码保持可审阅格式
本变更新增或修改的 Java Rich Tool Runtime 文件 MUST 使用正常多行格式表达字段、方法、builder、复杂条件和映射逻辑。

#### Scenario: 审阅 Repository 映射
- **WHEN** 审阅 DeepSearch Runtime Repository 或事务服务
- **THEN** 每个持久化字段映射 MUST 可单独识别，复杂事务条件 MUST 不压缩为横向单行代码
