## ADDED Requirements

### Requirement: 网页正文以真实 artifact 交付
`web_fetch` 在安全校验、响应限制和正文提取成功后 SHALL 将可保存正文写入受控 artifact storage，并通过工具 artifact descriptor 声明该对象。Java artifact 收集链路 SHALL 以现有准入规则将该对象关联到产生它的 Tool Invocation。

#### Scenario: 完整网页抓取成功
- **WHEN** `web_fetch` 提取的正文可在安全上限内完整保存
- **THEN** 工具 SHALL 返回一个可寻址的网页 artifact 引用和不含正文的受控结构化结果

#### Scenario: 网页正文受安全上限截断
- **WHEN** 抓取响应或可保存正文超过安全上限
- **THEN** 工具 SHALL 在 artifact 元数据和 observation 中声明截断事实，且 MUST NOT 将部分内容声明为完整网页 artifact

#### Scenario: artifact 写入失败
- **WHEN** 网页正文无法成功写入并声明为 artifact
- **THEN** 工具 SHALL 返回明确的失败或部分失败结果，且 MUST NOT 向 Agent 声称完整内容已经可用

### Requirement: Artifact 文本读取是受控分段读取
`artifact_read` SHALL 接受 `artifactId` 或 `storageKey`，并支持可选 `offset` 与 `limit`。系统 MUST 校验读取范围，执行单次读取硬上限，并返回读取长度、`hasMore` 和可继续使用的 `nextOffset`。

#### Scenario: 默认预览 artifact
- **WHEN** Agent 仅提供 artifact 引用而未提供 offset
- **THEN** 工具 SHALL 返回从开头开始的受控预览、总长度和继续读取位置

#### Scenario: 读取 artifact 后续片段
- **WHEN** Agent 提供有效的 offset 和 limit
- **THEN** 工具 SHALL 返回该范围内的受控片段并提供后续位置或文件结束事实

#### Scenario: 无效读取范围
- **WHEN** Agent 提供负 offset、非正 limit 或超出服务端允许值的 limit
- **THEN** 工具 SHALL 返回可行动的参数错误 observation，且不得读取或泄漏 artifact 正文

### Requirement: Artifact 读取结果不复制全文
`artifact_read` 的结构化结果和 ledger 事实 MUST 只保存 artifact 身份、名称、类型、总长度、读取范围和继续读取元数据。完整或预览正文只能以受控长度存在于当前工具的 `llmObservation` / output 文本中，并且不得作为 canonical ledger result 持久化。

#### Scenario: 读取大型 artifact 的调用记录
- **WHEN** `artifact_read` 成功读取大型文本的一段内容
- **THEN** 该 Tool Invocation SHALL 不包含 artifact 完整正文或该段正文的结构化副本
