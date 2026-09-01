## 1. 配置与客户端运行时

- [x] 1.1 扩展 Agent Repository，复用旧 DAO 查询并解析全部启用 MCP 配置
- [x] 1.2 实现官方 SSE、STDIO、Streamable HTTP Transport 的 MCP 客户端工厂
- [x] 1.3 实现轻量 MCP Runtime Registry，完成初始化、工具发现、失败隔离和客户端关闭

## 2. 动态工具接入

- [x] 2.1 定义 MCP 动态工具描述与稳定命名空间规则，校验名称/schema 并拒绝冲突
- [x] 2.2 将 McpToolAccessor 与 McpToolAdapter 从 placeholder 改为真实 tools/call 执行
- [x] 2.3 修改 DefaultToolCollectionFactory，追加 Registry 已发现工具并停止静态 MCP placeholder 路径

## 3. 结果、Ledger 与 Artifact

- [x] 3.1 实现 TextContent、TextResourceContents、structuredContent 和 ResourceLink 的受控结果映射
- [x] 3.2 实现 isError、异常与 partial_success 的 ToolResultPayload 语义及精简 MCP ledgerFacts
- [x] 3.3 实现 ImageContent、AudioContent、BlobResourceContents 的校验、Artifact 写入和完整 descriptor 构造
- [x] 3.4 验证 DefaultToolRunner 继续以 sourceType=mcp 记录调用并让 descriptor 进入现有 Artifact 登记链

## 4. 验证与交接

- [x] 4.1 补充 Repository、Registry、命名隔离、动态 ToolCollection 和生命周期定向测试
- [x] 4.2 补充文本/结构化/失败/ResourceLink/二进制 Artifact/无 Base64 泄漏的结果映射测试
- [x] 4.3 执行定向 Maven 测试与必要回归，记录真实通过项及未验证边界
- [x] 4.4 新增 MCP Runtime 阶段交接文档，按完成事实、未完成项、范围外问题和已修复故障分栏记录
