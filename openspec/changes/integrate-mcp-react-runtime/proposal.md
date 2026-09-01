## Why

旧 MCP 管理功能已经能够保存并启用 SSE、STDIO 和 Streamable HTTP 配置，但新的 ReAct Runtime 仍只暴露静态占位工具，无法发现或调用数据库中已经启用的 MCP 工具。现在需要复用官方 Spring AI/MCP SDK 和现有 ToolRunner、Ledger、Artifact 链，把旧配置以轻量方式接入新 Runtime。

## What Changes

- 从 `ai_client_tool_mcp` 读取全部 `status=1` 的 MCP 配置，不引入新 Runtime 的 client 绑定或新数据库表。
- 使用官方 MCP Java SDK 建立客户端、完成初始化和 `tools/list`，将远端工具以带稳定 MCP 命名空间的动态 `BaseTool` 加入 ReAct ToolCollection。
- 通过官方 `tools/call` 执行工具，并把文本、结构化内容、错误和内容资源映射为现有 `ToolResultPayload`，继续经过 ToolRunner、Tool Invocation Ledger 和 LLM observation。
- 对可物化的图片、音频和二进制内容复用现有 Artifact Writer，返回完整 artifact descriptor，使其进入既有登记、事件、预览、下载和 Replay 链；资源链接第一版只作为受控元数据返回，不自动下载。
- 对 MCP 错误、部分成功、Base64/大内容边界和敏感元数据做必要处理，不增加 MCP 专属前端、Ledger 或 Renderer。

## Capabilities

### New Capabilities

- `mcp-react-runtime`: 定义启用 MCP 配置的动态发现、隔离命名、工具调用、结果观察、失败语义及 Artifact 物化行为。

### Modified Capabilities

无。

## Impact

- 影响新 ReAct Runtime 的 ToolCollection 构建、MCP Tool Adapter、ToolRunner 结果与 Ledger 事实映射。
- 复用旧 MCP DAO、配置 VO 和管理后台，不改变现有管理 API 或数据库结构。
- 复用项目已有 Spring AI 1.1.0、MCP Java SDK、Artifact Storage、Runtime Event 和 Replay 能力。
- 不改变普通 Java/Python/Skill/Rich Tool 的既有执行合同，也不新增前端协议。
