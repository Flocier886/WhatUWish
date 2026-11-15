## Why

本站已接入定制 OpenCLI 1.8.8 的 `browser`、`agent_browser` 和 Relay，但运行时 skill 库没有 OpenCLI 使用指引。模型此前会读取超长 `list -f json`，在有限步骤内错过目标站点；新 skill 运行时已具备按需发现和读取能力，现在需要搬入与实际命令版本匹配的 OpenCLI skill。

## What Changes

- 从参考项目与其同版本 OpenCLI 源码搬入 `opencli-usage`、`opencli-browser`、`smart-search` 的完整主文档，直接在各自 `SKILL.md` 中适配本站工具合同，并保留 `smart-search` 的分类参考资料。
- 把发现站点、查看参数、运行站点适配器和直接操作浏览器的指引映射到本站 `browser`/`agent_browser(args)`，避免指向未实现的 `code_mode` 或把 E2B `bash` 当成本机 Relay。
- 明确固定 1.8.8 与 GitHub 当前 2.x README 的命令差异；不在本阶段升级 CLI/扩展或安装作者/修复类 skill。
- 通过 skill 注册与工具合同测试、代表性真实 Agent 任务验证可发现、可调用、可解释结果。

## Capabilities

### New Capabilities

- `opencli-runtime-skills`: 让 Agent 按需加载与本站 OpenCLI 版本、浏览器工具和登录态边界匹配的使用指引。

### Modified Capabilities

无。

## Impact

主要影响 `runtime/skills`、相关定向测试及交接文档。复用现有 Java OpenCLI、Relay、Kernel 与 skill 运行时，不新增 API、数据库表或私密配置。
