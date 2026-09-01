## ADDED Requirements

### Requirement: 工具调用使用单一的受控终态快照
系统对新写入的 Tool Invocation SHALL 使用版本化的 canonical request/response payload。响应快照 MUST 仅包含调用身份、状态、错误、耗时、`llmObservation`、一个受控 `result`、artifact 引用和允许的扩展属性；系统 MUST NOT 默认重复写入同一结果的 `outputText`、`outputData`、`structuredOutput`、`rawPayload` 或 `ext_json` 副本。

#### Scenario: 普通工具成功后的新账本记录
- **WHEN** 普通工具成功返回 observation、受控结构化结果和 artifact 引用
- **THEN** 新写入的 `response_payload_json` 使用 v2 并只包含一次 observation、一次 result 和一次 artifact 引用集合

#### Scenario: Rich Tool 成功后的新账本记录
- **WHEN** DeepSearch 等 Rich Tool 返回受控终态摘要
- **THEN** 账本 SHALL 不以多个并列 payload 字段重复保存同一份终态摘要

### Requirement: 调用账本不得默认保存未受控的大内容
系统 MUST NOT 将网页正文、artifact 完整正文、完整 DeepSearch 报告、完整 evidence、上游原始响应、Prompt、token 明细或内部临时路径写入普通 Tool Invocation 的 canonical response payload、默认 Runtime Event 或默认 Replay 输入。

#### Scenario: artifact 读取长文本
- **WHEN** 工具读取长度超过单次预览预算的文本 artifact
- **THEN** Tool Invocation 的 canonical result SHALL 只记录定位元数据和读取范围而不含完整正文

#### Scenario: DeepSearch 完成交付
- **WHEN** DeepSearch 返回研究报告和 evidence package artifact
- **THEN** Tool Invocation SHALL 仅保存受控研究摘要和 artifact 引用而不含完整报告或 evidence 正文

### Requirement: Observation 是 ReAct 的受控决策输入
每个工具 SHALL 自行提供可行动、限长的 `llmObservation`。系统 MUST 将该字段作为 ReAct TOOL message 和当前步骤 observation 的优先内容，且 MUST NOT 通过全局规则自动拼接完整结构化结果。

#### Scenario: 网页抓取结果进入 ReAct
- **WHEN** `web_fetch` 成功抓取并登记网页 artifact
- **THEN** Agent SHALL 看到标题、最终 URL、受控摘要、内容限制和 artifact 引用，而不是完整网页正文

#### Scenario: 工具 observation 超出预算
- **WHEN** 工具生成的 observation 超出其服务端预算
- **THEN** 工具 SHALL 返回带截断事实和继续动作提示的受控 observation

### Requirement: 历史 v1 记录只读兼容
系统 SHALL 保持对已存在 v1 Tool Invocation payload 的读取/诊断兼容，但 MUST NOT 为新写入继续双写 v1 与 v2 形态，也 MUST NOT 批量重写历史行。

#### Scenario: 查询历史调用记录
- **WHEN** 读取 schemaVersion 为 1 的历史 Tool Invocation
- **THEN** 查询或诊断代码 SHALL 按旧形态读取而不要求历史数据迁移

