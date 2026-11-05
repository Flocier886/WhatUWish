## ADDED Requirements

### Requirement: 多上游公域搜索
系统 SHALL 支持配置 Grok、GPT Responses、Exa、Tavily、Brave 作为公域搜索上游，并将带可用公开 HTTP(S) URL 的候选统一为来源结果。

#### Scenario: 普通搜索失败切换
- **WHEN** 首选 Provider 超时、认证失败、限流、协议错误或没有可用来源，且后续 Provider 已配置
- **THEN** `web_search` 按配置顺序尝试后续 Provider，并返回首个可用来源集合及其 Provider 信息

#### Scenario: 研究搜索聚合
- **WHEN** DeepSearch 配置多个 Provider
- **THEN** 研究流程仍可聚合去重多个上游候选，单个上游失败不使其他成功来源丢失

#### Scenario: 原生搜索摘要
- **WHEN** GPT 或 Grok 返回搜索摘要和引用链接
- **THEN** 普通搜索同时保留摘要及来源候选

#### Scenario: 无引用摘要
- **WHEN** GPT 或 Grok 仅返回搜索摘要且其他已配置 Provider 均无引用来源
- **THEN** 普通搜索保留摘要并明确标记它没有可引用来源

### Requirement: 域名筛选
`web_search` SHALL 支持互斥的 `allowed_domains` 和 `blocked_domains`，并在上游请求及规范化结果上执行过滤。

#### Scenario: 过滤结果
- **WHEN** 调用方指定允许或禁止的域名列表
- **THEN** 返回来源仅包含满足主机名边界的 URL，并保留来源标题、链接、摘要与 Provider

#### Scenario: 冲突过滤
- **WHEN** 同时指定非空允许列表和禁止列表，或提供无效域名
- **THEN** 工具返回可解释的参数错误，不发出搜索请求

### Requirement: 网页来源提炼
`web_fetch` SHALL 可选地按 `prompt` 对已抓取网页正文提炼，并始终登记原始提取正文的 source Artifact。

#### Scenario: 成功提炼
- **WHEN** 抓取成功且传入 prompt，提炼模型返回非空内容
- **THEN** observation 包含有限长度的提炼内容、最终 URL 和原始 source Artifact ID

#### Scenario: 提炼失败
- **WHEN** 抓取及 Artifact 登记成功，但提炼模型失败
- **THEN** 工具保留可追溯来源，返回受限原文和降级事实，不宣称模型提炼成功

#### Scenario: 兼容旧调用
- **WHEN** `web_fetch` 未传 prompt
- **THEN** 保持原有抓取、Artifact 登记和摘要行为

### Requirement: 分阶段验证
4A 的实施记录 MUST 区分离线验证与新增 Provider 真实联网验收。

#### Scenario: 等待配置
- **WHEN** 新增 Provider 的用户凭据尚未配置且用户未下令真实测试
- **THEN** 交接记录只声明已完成实现及离线验证，并列出真实测试的配置与完成条件
