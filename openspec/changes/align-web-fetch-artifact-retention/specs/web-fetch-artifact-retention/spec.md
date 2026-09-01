## ADDED Requirements

### Requirement: 网页正文完整保留为 artifact
系统 SHALL 在 `web_fetch` 成功提取并通过既有安全校验后，将完整提取正文写入 artifact storage。用于 LLM observation 的摘要额度不得截断 artifact 正文。

#### Scenario: 长网页抓取成功
- **WHEN** `web_fetch` 提取到长度超过 observation 摘要额度的网页正文
- **THEN** 新建 artifact 的存储正文 MUST 等于完整提取正文，且不会只保存摘要前缀

#### Scenario: artifact 写入失败
- **WHEN** 完整正文无法写入 artifact storage
- **THEN** 工具 MUST 返回明确的 artifact 存储失败结果，且不得声称 artifact 已交付

### Requirement: 首次网页抓取 observation 保持行动摘要
系统 SHALL 使成功的 `web_fetch` LLM observation 只包含抓取身份事实、最多 500 字符的正文摘要、artifact 引用和 `artifact_read` 的下一步指引。artifact 元数据追加 MUST NOT 包含正文或正文内容摘要。

#### Scenario: 抓取超过摘要额度的网页
- **WHEN** `web_fetch` 成功抓取的正文超过 500 字符
- **THEN** LLM observation MUST 仅包含正文前 500 字符的摘要和截断事实，不得包含其余正文

### Requirement: artifact 正文按需分段读取
系统 SHALL 允许 `artifact_read` 通过 `offset` 和 `limit` 读取完整保存 artifact 的一个片段。默认单次正文读取额度 MUST 为 5,000 字符，并且结构化结果 MUST 返回 `hasMore` 与适用时的 `nextOffset`。

#### Scenario: 读取长 artifact 的首段
- **WHEN** 调用方未提供 `limit` 读取长度超过 5,000 字符的 artifact
- **THEN** 工具 MUST 返回前 5,000 字符、`hasMore=true` 以及值为 5,000 的 `nextOffset`

#### Scenario: 读取后续段
- **WHEN** 调用方提供前一段返回的 `nextOffset`
- **THEN** 工具 MUST 从该位置继续读取完整 artifact 的后续内容，而不是报告 artifact 在旧摘要长度处结束
