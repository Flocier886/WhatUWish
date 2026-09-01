## ADDED Requirements

### Requirement: 从启用配置发现 MCP 工具
系统 MUST 从 `ai_client_tool_mcp` 读取全部 `status=1` 的配置，并使用官方 MCP Java SDK 初始化对应 Transport、调用 `tools/list`，将有效远端工具加入新 ReAct Runtime；系统 MUST NOT 要求 client 绑定或新增 MCP 配置表。

#### Scenario: 启用配置被动态发现
- **WHEN** 数据库存在一个 `status=1` 且可连接的 MCP Server
- **THEN** 新 ReAct ToolCollection 包含该 Server 通过 `tools/list` 返回的有效工具

#### Scenario: 禁用配置不进入 Runtime
- **WHEN** 数据库中的 MCP 配置状态不是 `1`
- **THEN** 系统不建立该配置的 Runtime 客户端，也不向模型暴露其工具

#### Scenario: 单个 Server 不可用
- **WHEN** 某个启用 MCP Server 初始化或工具发现失败
- **THEN** 系统跳过该 Server 并保留其他 MCP Server 与非 MCP 工具可用

### Requirement: MCP 工具名称隔离且保留远端身份
系统 MUST 为动态 MCP 工具生成包含 mcpId 和远端工具名的稳定暴露名称，并在实际调用时使用原始远端工具名；规范化后的名称冲突 MUST 被明确拒绝而不是静默覆盖。

#### Scenario: 不同 Server 存在同名工具
- **WHEN** 两个启用 MCP Server 都声明名为 `search` 的工具
- **THEN** 模型看到两个不同命名空间的工具，且各自调用对应 Server 的原始 `search`

#### Scenario: 模型获得远端 schema
- **WHEN** MCP 工具通过 `tools/list` 返回名称、描述和 inputSchema
- **THEN** 动态 BaseTool 向模型暴露对应描述和参数 schema

### Requirement: MCP 调用经过现有工具运行时
系统 MUST 通过官方 `McpSyncClient.callTool()` 执行远端工具，并将结果映射为现有 `ToolResultPayload`，使调用继续经过 DefaultToolRunner、Tool Invocation Ledger 和 observation 链；系统 MUST NOT 使用绕过该链的自动 ToolCallback 执行方式。

#### Scenario: 文本工具成功
- **WHEN** MCP 返回成功的 `TextContent`
- **THEN** ToolResultPayload 为成功，LLM observation 包含限长后的关键文本，Ledger 标识 `sourceType=mcp`

#### Scenario: 远端报告工具错误
- **WHEN** `CallToolResult.isError` 为 true
- **THEN** ToolResultPayload 为 `success=false/status=failed` 并包含明确错误码、错误信息和可供模型恢复的 observation

#### Scenario: 返回结构化内容
- **WHEN** MCP 返回 `structuredContent`
- **THEN** 受控结构进入 `structuredOutput`，observation 提供限长可读摘要

### Requirement: MCP 内容遵守安全观察边界
系统 MUST 按 MCP Content 类型生成可决策结果，并且 MUST NOT 将 Base64、大正文、敏感 meta 或内部 storage locator 写入 LLM observation、Tool Ledger、SSE 或 Replay。

#### Scenario: 返回资源链接
- **WHEN** MCP 返回 `ResourceLink`
- **THEN** 系统只返回受控的名称、URI、MIME、描述和大小元数据，不自动下载或登记 Artifact

#### Scenario: 返回小型文本资源
- **WHEN** MCP 返回大小处于限制内的 `TextResourceContents`
- **THEN** 文本内容以限长形式进入 observation，且不创建 Artifact

#### Scenario: 返回超长文本
- **WHEN** MCP 文本或结构化内容超过 observation 限制
- **THEN** 系统截断并明确标记限制，Ledger 和前端事件中不出现完整大正文

### Requirement: 二进制 MCP 内容可形成正式 Artifact
系统 MUST 对受支持的 `ImageContent`、`AudioContent` 和 `BlobResourceContents` 校验 Base64、MIME 与大小，并在校验通过时复用 ArtifactContentWriter 写入现有存储、返回完整 artifact descriptor，使 DefaultToolRunner 的既有 Artifact 链完成登记与前端交付。

#### Scenario: 图片内容物化成功
- **WHEN** MCP 返回合法且大小允许的图片内容
- **THEN** 结果包含 `visible/output` 完整 artifact descriptor，observation 只包含摘要和 artifactId，现有 Artifact Runtime 能登记该文件

#### Scenario: Base64 内容非法或过大
- **WHEN** 二进制 MCP 内容无法解码、MIME 不受支持或超过大小限制
- **THEN** 系统不写入 Artifact，不在 observation 中回显 Base64，并返回明确失败或部分成功状态

#### Scenario: 部分内容物化失败
- **WHEN** MCP 同时返回可用文本和无法物化的二进制内容
- **THEN** ToolResultPayload 为 `partial_success`，保留可用文本并明确说明未交付的内容

### Requirement: MCP Runtime 生命周期保持轻量和隔离
系统 MUST 在应用生命周期内复用已初始化的 MCP 客户端，并在容器销毁时关闭客户端；第一版工具清单以启动时加载为边界，不要求数据库热刷新。

#### Scenario: 多次创建 ToolCollection
- **WHEN** 多个 Agent Run 依次创建 ToolCollection
- **THEN** 系统复用已发现的 MCP 定义和客户端，而不是为每个 Run 重启 STDIO 进程或重新初始化 Server

#### Scenario: 应用关闭
- **WHEN** Spring 容器销毁 MCP Runtime Registry
- **THEN** Registry 关闭其拥有的 MCP 客户端并释放 Transport 资源
