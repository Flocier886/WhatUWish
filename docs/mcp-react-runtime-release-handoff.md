# MCP ReAct Runtime 接入阶段交接

> **当前状态：`integrate-mcp-react-runtime` 已完成实现、定向自动化回归和百度 AIsearch 文本型 MCP 真实端到端验收；二进制内容与 Artifact 分支因当前没有可用真实 MCP Server，已明确保留为待补测项，等待用户代码审核。**
>
> 本阶段没有数据库迁移、前端改动、提交、推送或 OpenSpec 归档。后续状态以本文和
> `openspec/changes/integrate-mcp-react-runtime/` 为准。

## 1. 本阶段范围

本阶段将旧管理功能中 `ai_client_tool_mcp` 的全部启用配置接入新的 ReAct Runtime：

```text
ai_client_tool_mcp(status=1)
  -> 官方 MCP Java SDK Transport + initialize + tools/list
  -> 带 mcpId 命名空间的动态 BaseTool
  -> 新 ReAct ToolCollection / 原生 LLM tool definitions
  -> tools/call
  -> ToolResultPayload
  -> DefaultToolRunner / Tool Invocation Ledger / LLM observation
  -> 可选 ArtifactContentWriter / Artifact Runtime / Live + Replay 文件交付
```

新 Runtime 不引入 client 绑定，不新增数据库表，也不自行实现 MCP JSON-RPC、SSE、STDIO 或
Streamable HTTP 协议。

## 2. 已验证的完成事实

- `IAgentRepository.queryEnabledAiClientToolMcpVOList()` 直接复用旧
  `IAiClientToolMcpDao.queryEnabledMcps()`，并解析现有 SSE、STDIO、`streamableHttp/streamable_http`
  Transport JSON；不经过 `agentId -> clientId -> mcpId`。
- `McpClientRuntimeFactory` 使用项目当前 MCP Java SDK 创建三种官方 Transport，完成同步客户端初始化；
  HTTP 配置兼容“baseUri 已含 endpoint”和“baseUri + 独立 endpoint”两种旧数据形态。
- `McpRuntimeRegistry` 在 Spring 启动期加载启用配置、分页执行 `tools/list`、缓存客户端和不可变工具定义，
  同一 Server 的发现与调用通过锁串行；单 Server 失败被隔离，容器销毁时关闭已持有客户端。
- MCP 工具暴露名为 `mcp__<mcpId>__<remoteToolName>` 的规范化形式。不同 Server 的同名远端工具不会覆盖；
  规范化后仍冲突时拒绝整个冲突 Server 的本次定义，不留下没有客户端的半注册工具。
- `DefaultToolCollectionFactory` 不再创建 YAML MCP placeholder，而是在已有 Java/Python/Rich/Skill 工具后
  追加 Registry 动态定义。工具 description 和 inputSchema 来自 `tools/list`，实际 `tools/call` 使用未改写的
  原始远端工具名。
- `CallToolResult.isError=true` 与调用异常分别映射为明确失败，不再出现“错误字符串被当成功”的问题；
  仍有文本可用但二进制物化失败时返回 `partial_success`。
- `TextContent`、小型 `TextResourceContents`、`structuredContent` 与 `ResourceLink` 已有受控 observation 和
  structuredOutput；`ResourceLink` 不自动下载、不登记 Artifact。
- structuredOutput 会递归限长并剔除 Base64/blob/meta/storage locator 类字段；Tool observation、toolResult 和
  MCP ledgerFacts 均不保存 Base64、大正文、敏感 meta 或 storage key/ref。
- `ImageContent`、`AudioContent`、`BlobResourceContents` 共用受限物化路径：校验 Base64、MIME、单文件/总大小，
  并对常见 PNG/JPEG/GIF/WebP、MP3/WAV/Ogg、PDF 校验文件签名。成功后经 `ArtifactContentWriter` 写入当前
  Local/S3 后端并返回 `visible + output` 完整 descriptor。
- Artifact descriptor 已通过 `ArtifactRuntimeCollector` 完整性测试；运行时继续由 DefaultToolRunner 登记到
  Artifact Registry/Ledger 并沿既有 `ARTIFACT_CREATED`、文件卡、Preview/Download、History Replay 链交付，
  MCP 层没有新增前端协议或 Renderer。
- DefaultToolRunner 仍通过 `McpToolAdapter` 识别 `sourceType=mcp`，Tool Invocation Ledger 与普通工具保持同一
  生命周期；MCP 只在 `ledgerFacts` 中补充 mcpId、远端/暴露名、Transport、Content 类型/数量和 Artifact 数量。
- 2026-09-01 使用数据库中唯一启用的百度 AIsearch MCP 完成真实 Run：应用启动时官方 SDK 成功协商
  `2024-11-05` 协议并通过 `tools/list` 发现 1 个工具；模型根据自然语言要求实际选择
  `mcp__5006__AIsearch`，完成远端搜索、observation 消费、最终回答、Live SSE、Tool Ledger 与 History Replay。

## 3. 自动化验证证据

当前定向命令：

```powershell
mvn -o -pl ai-agent-station-study-app -am -DskipTests=false `
  '-Dtest=McpRuntimeSupportTest,AgentRepositoryMcpTest,DefaultToolCollectionFactoryTest,ToolRunnerTest' `
  '-Dsurefire.failIfNoSpecifiedTests=false' test
```

最近一次完整结果为 `18 tests, 0 failures, 0 errors`，8 个 Maven reactor 模块均为 `SUCCESS`。覆盖：

- 启用配置查询和旧 Transport JSON 解析；
- 动态命名、原始远端名调用、schema 透传、Server 失败隔离和客户端关闭；
- 静态 placeholder 被动态 MCP 工具替代并进入 LLM tool definitions；
- Text/structured/ResourceLink、远端错误、调用状态与 `sourceType=mcp`；
- Image/Blob Artifact descriptor、Collector 接受和 Base64/storage locator 不泄漏；
- 文本可用而二进制失败时的 `partial_success`。

离线 Maven 构建持续存在既有 settings 警告：IDE Maven `settings.xml` 中有无法识别的嵌套 `<settings>`；
本阶段命令仍正常完成依赖解析、编译和测试。

### 3.1 真实百度 MCP 验收证据

- 验收前按当前工作树重新执行 `mvn -o -DskipTests package`，8 个 Maven reactor 模块全部 `SUCCESS`。
- Java 应用以 `dev` 配置真实启动在 `8091`；启动日志确认 MCP Server 实现为 `AIsearch 1.4.1`，
  `mcpId=5006` 加载成功且 `toolCount=1`。
- 通过正式 `POST /api/v1/runtime-events/run` 发送自然语言搜索任务，Run
  `d92395d0-4efb-4f23-aace-f6b1d3fa1056` 在第 1 步选择 `mcp__5006__AIsearch`，远端调用成功并在第 2 步基于
  observation 形成最终回答。
- Live SSE 的事件 `sequence` 从 `1` 连续到 `12`，包含关联一致的 `TOOL_STARTED`、`TOOL_RESULT` 和
  `RUN_COMPLETED`；本次文本型 MCP 按预期没有 Artifact。
- MySQL `tool_invocation_ledger` 中该调用的 `tool_type=mcp`、`status=success`，响应载荷
  `sourceType=mcp`；History Replay 返回 `COMPLETED`、`historical=true`、`dataIncomplete=false`，并重建出同一
  MCP 工具的开始与成功结果事件。

## 4. 本阶段尚未完成项及完成条件

- 当前真实 Server 只提供文本搜索，尚未对 `ImageContent`、`AudioContent`、`BlobResourceContents`、
  `ResourceLink`、远端 `isError=true` 和“文本可用但二进制物化失败”的 `partial_success` 做真实服务验收。
  这些分支已有自动化覆盖，但不得表述为真实通过。完成条件：面试后准备能稳定返回对应 Content/错误类型的真实
  MCP Server，分别验证 Artifact 登记、Live/Replay 文件交付、失败与部分成功语义；其中 Audio 还需真实音频样本。
- 用户尚未完成代码审核和最终验收。完成条件：用户明确批准后再决定提交、推送和 OpenSpec 归档；本窗口不得
  自动执行这些操作。

## 5. 发现但不属于本阶段的问题

- 第一版 MCP 配置和 tools/list 是应用启动时快照；数据库状态变化需要重启应用，不包含热刷新、健康检查平台或
  管理端运行状态展示。
- `ResourceLink` 第一版只返回受控元数据，不自动下载；MCP 图片也不会自动转换成模型原生多模态输入。
- 没有 MCP 专属前端、presentation、Ledger 表、权限模型或内部 Artifact 展示治理；文件交付完全复用通用链。
- 当前自动化测试覆盖 Image 与 Blob 的实际物化，Audio 使用同一代码路径但尚未单独提供真实音频样本验收。
- 最终回归前曾有一次 reactor 增量编译在 domain 已产出目标 class 后，case 模块临时报告大量既有 domain 类型不可见；
  未修改相关源码，核验目标 class/jar 完整后以原命令立即复跑即通过，当前无法稳定复现。该现象不属于 MCP 业务
  失败，但在工作树仍有大量并行改动时应继续留意增量构建稳定性。
- `FlowAgentMCPTest` 等旧测试文件存在疑似不应长期保留在源码中的真实凭据。本文不复制具体值；应另行完成凭据
  轮换和测试配置外置，不能把本次 MCP Runtime 接入视为已经解决该安全问题。
- 本次真实验收发现 `/api/v1/admin/ledger/facts` 和 `/api/v1/admin/ledger/run-view` 在当前 Maven 构建产物中会因
  `@RequestParam` 未显式声明参数名、编译产物又未保留反射参数名而返回 `500`。这不是 MCP 落账失败：本次调用已
  通过数据库记录和正式 History Replay 双重确认。该通用 Ledger 管理查询接口问题不在本阶段顺手修改，应单独修复。

## 6. 已修复且不应重复挂账的中间故障

- 最初的 HTTP 地址兼容逻辑可能把完整 `/mcp` 或 `/sse` URL 与 endpoint 重复拼接；现已区分完整 URL 与
  baseUri + endpoint 两种配置。
- 最初发现某 Server 的工具过程中若发生全局名称冲突，可能先写入该 Server 的部分定义；现改为每 Server 临时
  收集并在冲突检查通过后一次性合入。
- 既有测试曾把 MCP placeholder 的成功字符串当作正确结果；现已改为真实 McpToolAccessor 结果与动态定义测试。
- 首次定向 Maven 命令被 PowerShell 将逗号和点号属性误解析；已通过给完整 `-D...` 参数加引号修复，属于命令
  转义问题，不是代码或测试失败。

## 7. 关键代码入口

- 配置：`IAgentRepository.queryEnabledAiClientToolMcpVOList()`、`AgentRepository`
- 客户端：`McpClientRuntimeFactory`、`McpClientRuntime`
- 发现/生命周期：`McpRuntimeRegistry`、`McpToolDefinition`
- ReAct 接入：`DefaultMcpToolAccessor`、`McpToolAdapter`、`DefaultToolCollectionFactory`
- 结果与文件：`McpToolResultMapper`、既有 `DefaultToolRunner`、`ArtifactRuntimeCollector`
- 测试：`McpRuntimeSupportTest`、`AgentRepositoryMcpTest`、`DefaultToolCollectionFactoryTest`、`ToolRunnerTest`
