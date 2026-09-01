## ADDED Requirements

### Requirement: 可配置的真实网页搜索

系统 MUST 通过 Python Tool Runtime 为 `web_search` 提供真实 Search Provider 调用，不得向调用方返回伪造的搜索 URL 或占位结果。Provider 选择、端点、凭证和超时 MUST 由受控部署环境配置；缺失必要配置、认证失败、限流、超时或 Provider 响应无法解析时，系统 MUST 返回稳定、可读且不泄露凭证的失败结果。

#### Scenario: 已配置 Provider 的搜索成功

- **WHEN** 调用方以有效 query 调用 `web_search` 且部署配置了可用 Provider
- **THEN** 工具返回来自 Provider 的真实候选来源，并为每条来源提供标题、规范 HTTP(S) URL、域名、摘要、Provider 和排序位次
- **AND** LLM observation 只包含受预算限制的来源摘要，不包含 Provider 原始响应或凭证

#### Scenario: Provider 未配置

- **WHEN** 调用方调用 `web_search` 但未配置 Provider 名称、端点或必要凭证
- **THEN** 工具返回明确的 `search_provider_not_configured` 失败语义
- **AND** 系统不得以占位链接、空成功结果或伪造来源掩盖配置问题

### Requirement: 稳定的搜索结果与 observation 预算

系统 MUST 为 `web_search` 输出稳定的结构化命中项，每项至少包含 `title`、`url`、`domain`、`snippet`、`provider` 和 `rank`。系统 MUST 限制单次结果数、单条摘要长度和 LLM observation 长度，避免将完整 Provider 载荷或无限量来源注入 ReAct 上下文。

#### Scenario: Provider 返回超出请求上限的来源

- **WHEN** Provider 返回的候选来源数量超过工具请求允许的 limit
- **THEN** 工具只返回 limit 范围内、按稳定排序处理的命中项
- **AND** metadata 说明请求的 limit 与实际返回数量

### Requirement: 安全的网页抓取目标校验

系统 MUST 在 `web_fetch` 发出请求前仅接受 HTTP(S) URL，并拒绝 localhost、私网、链路本地、保留、未指定、多播或其他非公网 IP 目标。系统 MUST 对每次重定向的目标重复执行 URL、DNS 与 IP 校验，不能只验证初始 URL。

#### Scenario: 初始 URL 指向本机服务

- **WHEN** 调用方以 `http://localhost/...`、`127.0.0.1` 或 IPv6 loopback 地址调用 `web_fetch`
- **THEN** 工具在不发出目标请求的情况下返回 `fetch_target_not_allowed` 失败语义

#### Scenario: 公网 URL 重定向到私网地址

- **WHEN** 初始公网 URL 返回重定向，且重定向目标解析为私网或本机地址
- **THEN** 工具中止抓取并返回受控失败
- **AND** 工具不得读取或返回重定向目标的响应正文

### Requirement: 抓取响应预算与文本边界

系统 MUST 对 `web_fetch` 设置连接、读取和总超时、最大响应字节数以及文本 MIME 白名单。系统 MUST 只返回受正文长度预算限制的可读文本、标题、最终 URL、状态/提取元数据和截断状态；普通网页正文不得在本阶段自动登记为 artifact。

#### Scenario: 响应体超过最大字节数

- **WHEN** 目标响应在读取过程中超过配置的最大响应字节数
- **THEN** 工具中止读取并返回 `fetch_response_too_large` 失败语义
- **AND** 系统不得继续下载剩余内容或生成 artifact

#### Scenario: 目标返回二进制内容

- **WHEN** 目标响应的 MIME 类型不是允许的 HTML、Markdown 或纯文本类型
- **THEN** 工具返回 `fetch_content_type_not_allowed` 失败语义
- **AND** 不将该响应内容写入 `structured`、observation 或 artifact

### Requirement: Java 与 Python 工具契约一致

Java 开发与测试运行配置 MUST 声明与 Python Registry 一致的 `web_search` 和 `web_fetch` 工具名称、endpoint 和参数 schema。Python 返回的受控成功或失败结果 MUST 能通过现有 Java Tool Adapter 形成可读 observation 与普通 Tool Invocation Ledger 事实，而不需要在本阶段新增 Rich Tool Adapter 或专属前端事件。

#### Scenario: Python 搜索返回受控配置失败

- **WHEN** Java ReAct 通过现有 Python Tool Adapter 调用未配置 Provider 的 `web_search`
- **THEN** ReAct 获得可读的失败 observation 并能继续或结束当前任务
- **AND** ledger 记录本次 Tool Invocation 的失败事实，而不是将其表示为 HTTP 通信异常或空成功结果
