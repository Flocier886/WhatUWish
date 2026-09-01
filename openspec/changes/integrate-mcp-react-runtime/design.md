## Context

项目旧 Agent 已通过 Spring AI/MCP Java SDK 支持 SSE、STDIO 和 Streamable HTTP，并由 `ai_client_tool_mcp` 保存配置；新 ReAct Runtime 则以 `BaseTool -> DefaultToolRunner -> Tool Invocation Ledger/Observation -> Artifact Runtime` 为正式工具链，目前 MCP 仅有静态 placeholder。此次接入需要保留新 Runtime 的事实与产物治理，同时直接复用旧配置和官方协议实现。

## Goals / Non-Goals

**Goals:**

- 将数据库内全部启用 MCP Server 的远端工具动态加入每次新 ReAct ToolCollection。
- 使用官方 SDK 完成 Transport、初始化、发现和调用，保留项目现有 BaseTool、ToolRunner、Ledger 和 observation 合同。
- 正确区分 MCP 成功、失败与部分成功，并按 Content 类型提供有限、可决策且不含 Base64 的 observation。
- 将可验证的图片、音频和二进制内容写入现有 Artifact Storage，并通过完整 descriptor 接入已有交付链。
- 保持实现轻量，可独立测试，单个 MCP Server 不可用时不阻断其他本地工具和可用 MCP Server。

**Non-Goals:**

- 不恢复 `agentId -> clientId -> mcpId` 绑定，不新增 client 概念、数据库表或 MCP 专属 Ledger。
- 不实现 MCP JSON-RPC、SSE、STDIO、Session 或 Streamable HTTP 协议。
- 不新增 MCP 专属前端、Renderer、管理页面或 presentation 协议。
- 不自动下载 `ResourceLink`，不把 MCP 图片自动转换为模型原生多模态输入。
- 不在本阶段增加多租户权限、内部 Artifact 展示治理、热更新或复杂连接池平台。

## Decisions

### 1. Repository 直接提供全部启用配置

在 `IAgentRepository` 增加查询全部启用 MCP 配置的能力，由 infrastructure 复用 `IAiClientToolMcpDao.queryEnabledMcps()` 并统一解析现有 Transport JSON。新 Runtime 不经过 client 关联表。

备选方案是复用旧 `AiClientToolMcpVOByClientIds`，但它强制引入新 Runtime 不存在的 client 语义，且会丢失“全部启用即全局可用”的既定行为，因此不采用。

### 2. Registry 管理官方同步客户端和动态工具定义

新增轻量 MCP Runtime Registry：启动后加载启用配置，使用官方 `McpClient.sync(...)` 构建 `McpSyncClient`，执行 `initialize()` 与 `listTools()`，保存 `mcpId + remoteToolName` 到客户端的映射。Registry 对 ToolCollection 暴露不可变的工具定义列表，对 Adapter 暴露调用入口，并在销毁时关闭客户端。

单个 Server 初始化或发现失败只记录受控错误并跳过该 Server，不阻止应用启动或其他工具使用。第一版以应用启动时加载为边界，不实现数据库变更热刷新。

备选方案是直接使用 `SyncMcpToolCallbackProvider`，但它会让 MCP 调用绕过现有 `BaseTool/DefaultToolRunner`，无法统一失败、Ledger 与 Artifact，因此不采用。

### 3. 动态 BaseTool 使用稳定命名空间

每个远端工具转换为 `McpToolAdapter`，暴露名为 `mcp__<规范化 mcpId>__<规范化 remoteToolName>`，description 和 inputSchema 直接来自 `tools/list`。Adapter 内部仍保留原始 `mcpId` 和远端工具名，调用时不得把命名空间名称误传给 Server。

规范化仅用于满足模型工具名约束和防止重名；若规范化后仍碰撞，则该冲突工具不注册并给出明确诊断，禁止静默覆盖。

### 4. MCP 结果由专用 Mapper 转为 ToolResultPayload

Adapter 调用 Registry 的 `callTool()` 后，由 Mapper 按以下优先级生成结果：

- `TextContent` 和小型 `TextResourceContents`：限长后进入 observation，并保留受控结构摘要。
- `structuredContent`：进入 `structuredOutput`，observation 只包含限长、可读摘要。
- `ResourceLink`：只保留名称、URI、MIME、描述和大小等受控字段，不自动下载。
- `ImageContent`、`AudioContent`、`BlobResourceContents`：校验 Base64、MIME 和大小后尝试物化 Artifact；observation 只包含摘要和 artifactId。
- `CallToolResult.isError=true`：映射为 `success=false/status=failed`，保留明确 errorCode、errorMessage 和可供下一轮决策的 observation。
- 非文本物化失败但仍有可用文本/结构结果：映射为 `partial_success`；没有可用内容时映射为失败。

`ledgerFacts` 只保存 mcpId、远端/暴露工具名、Transport、内容类型/数量和物化结果，不保存 Base64、大正文、敏感 meta 或内部 storage locator。

### 5. Artifact 复用现有 Writer 与登记链

Mapper 使用 `ArtifactContentWriter` 写入受控 Local/S3 后，构造 ArtifactRuntimeCollector 所要求的完整 descriptor：稳定 artifactId、类型、`artifactRole=output`、`visibility=visible`、来源、文件名、storageType/ref/key、MIME、大小、摘要和 hash（可用时）。descriptor 通过 `ToolResultPayload.artifactDescriptors` 返回，由 DefaultToolRunner 后续统一登记和发布 `ARTIFACT_CREATED`。

Writer 只负责物理写入，不能把“Writer 成功”视为已经登记。若 descriptor 无法完整构造，则该内容不得作为成功 Artifact 返回；尽可能避免写入后无法登记的孤儿对象。

### 6. 与静态配置兼容但以动态发现为主

DefaultToolCollectionFactory 在现有静态 Java/Python/Rich/Skill 工具之后追加 Registry 动态发现的 MCP 工具。旧 YAML 中 `type=mcp` 的 placeholder 创建方式移除或停止使用，避免同一 MCP 工具出现两套定义；非 MCP 工具行为保持不变。

## Risks / Trade-offs

- [应用启动时某个 MCP Server 缓慢或不可用] -> 使用现有配置的有限 request timeout，逐 Server 隔离失败，保留本地工具可用性并输出明确诊断。
- [STDIO 客户端会启动外部进程] -> 只读取数据库中管理员明确启用的配置，完全复用 SDK Transport，不拼接 shell 命令。
- [恶意或超大 Base64 消耗内存] -> 解码前后限制大小、校验 MIME，Base64 永不进入 observation、Ledger、SSE 或 Replay。
- [远端 schema 或工具名不合法] -> 规范化暴露名并校验 schema；单个工具不可用不影响同 Server 的其他有效工具。
- [启动时快照无法即时反映数据库改动] -> 第一版接受重启刷新，换取简单、稳定的生命周期；热刷新另行立项。
- [Artifact Writer 成功但后续异常形成孤儿对象] -> 先完成输入校验和 descriptor 所需元数据计算，再写入并立即返回完整 descriptor；不在本阶段引入跨存储事务。

## Migration Plan

1. 部署代码前保持现有 `ai_client_tool_mcp` 表和管理后台不变，并确认启用配置可被当前应用访问。
2. 新版本启动时自动发现启用 MCP；不可用配置被跳过，不影响非 MCP Runtime。
3. 验证至少一个测试 MCP 的发现、调用、失败与 Artifact 路径后再在目标环境启用更多 Server。
4. 回滚只需回退代码；没有数据库迁移，也不会改变旧 Agent 的 MCP 配置数据。

## Open Questions

无阻塞问题。数据库热更新、ResourceLink 下载和模型原生多模态消费均明确留到后续按真实需求立项。
