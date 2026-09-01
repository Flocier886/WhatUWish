## ADDED Requirements

### Requirement: 多搜索 Provider 的安全聚合

系统 MUST 将 DeepSearch 的搜索上游建模为独立、可配置的 Provider 集合，而不是把某一家搜索 API 写入研究工作流。每个已配置 Provider MUST 返回规范化的候选命中；聚合器 MUST 在同一查询中有界并发调用 Provider、按规范化公开 HTTP(S) URL 去重、保留上游来源线索，并以稳定顺序向后续选源阶段提供候选。单个 Provider 失败 MUST 不取消同一查询的其他 Provider 结果。

#### Scenario: 两个 Provider 返回含重复 URL 的候选
- **WHEN** 同一研究查询由两个已配置 Provider 返回候选，其中部分 URL 仅 query 参数片段不同或完全相同
- **THEN** 聚合器 MUST 只向 DeepSearch 返回一个规范化后的候选来源，并保留其出现过的 Provider 名称作为来源线索
- **AND** 候选排序 MUST 不依赖网络返回完成顺序

#### Scenario: 一个 Provider 请求失败
- **WHEN** 多 Provider 搜索中一个 Provider 超时、认证失败或返回不合法响应
- **THEN** 系统 MUST 将受控失败类别写入研究限制和阶段计数，并继续消费其他 Provider 的有效候选
- **AND** 系统 MUST 不把失败 Provider 的密钥、认证头、完整响应或内部异常栈写入 SSE、artifact 或最终结果

### Requirement: Reader 与直连抓取的安全回退

系统 MUST 将正文提取与搜索 Provider 分离。无论是否启用 Reader，所有候选 URL MUST 先经过既有公开地址与 SSRF 安全校验。Reader 优先策略 MUST 在 Reader 请求超时、失败、返回非文本或正文不足时回退到安全直连抓取；Reader 输出只能作为待验证正文，不能自动提升候选来源的真实性或证据等级。

#### Scenario: Reader 成功返回可用正文
- **WHEN** Reader 优先策略已启用，且某个已验证公开 URL 的 Reader 响应在规定时间内返回足够的文本正文
- **THEN** 系统 MUST 将该正文标记为 Reader 提取结果并交给后续 quote 验证
- **AND** 系统 MUST 不跳过 URL 安全校验、选源预算或证据定位规则

#### Scenario: Reader 不可用
- **WHEN** Reader 超时、拒绝请求、返回错误响应或返回正文不足
- **THEN** 系统 MUST 在仍有抓取预算时使用现有安全直连抓取尝试同一 URL
- **AND** 最终阶段事件 MUST 表达 Reader 回退计数而不泄露 Reader 原始内容或认证信息

### Requirement: 正式配置兼容与显式失败

系统 MUST 支持一个可配置的搜索 Provider 列表和一个可选正文提取策略，同时兼容现有单 `web-search` Provider 配置。未配置第二 Provider 或 Reader 时，系统 MUST 继续使用现有 Tavily 与安全直连抓取；配置了不受支持 Provider 时，启动或调用 MUST 返回明确的配置错误，而不是静默忽略。

#### Scenario: 仅保留旧 Tavily 配置
- **WHEN** 本地配置仅包含既有 Tavily 的 `web-search` 字段且没有 Reader 配置
- **THEN** DeepSearch MUST 仍可创建搜索和抓取依赖
- **AND** 工作流 MUST 不因为缺少第二 Provider 或 Reader 而失败
