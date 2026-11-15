## Context

本站的 `browser`、`agent_browser` 以 argv 调用定制 OpenCLI 1.8.8；本机 Relay、可选 Kernel 及浏览器连接已在 4C 实现。master 仓库 `adapter-host/skills/` 与本站 `.local-opencli/adapter-host/skills/` 是相同版本；master `runtime/skills/opencli-browser` 的较新文档又加入本站不存在的 `code_mode`。GitHub 当前 OpenCLI README 描述 2.x 的分页 `list` 和新的浏览器命令语法，不适用于本站固定的 1.8.8。现有 skill 注册器只读取 `runtime/skills`，不会自动读取 `.local-opencli/adapter-host/skills`。

## Goals / Non-Goals

**Goals:**
- 注册 OpenCLI 使用、浏览器操作和搜索源路由三个运行时 skill，让模型按需发现、读取、调用现有工具。
- 以同版本 master 的完整 `SKILL.md` 为主文档，直接调整工具入口、命令示例、登录态和本站产物合同；仅来源分类等附属资料留在 `references/`。
- 验证真实模型在本站现有工具链上的调用与结果，不把 CLI 自检当成 Agent 验收。

**Non-Goals:**
- 不升级 OpenCLI/扩展到 2.x，不新增 `code_mode`，不复制作者、修复或 sitemap 编写 skill。
- 不把 E2B `bash` 当成本机 Edge Relay 的 OpenCLI 调用入口，不改变 Kernel 登录态。

## Decisions

1. 以 master 同代 `adapter-host/skills` 的 `opencli-usage`、`smart-search` 及其八个来源分类资料、master `runtime/skills/opencli-browser` 为底稿。完整正文直接放在本站各自的 `SKILL.md` 中，只修改与本站运行时冲突的调用入口；删除上游宿主的 `Bash(opencli:*)` 声明，不另设 `upstream.md`。这样 `skill_view` 的第一次读取就能得到实际指引。
2. `opencli-usage` 优先教模型用短 `browser({args:["--help"]})`、站点 `--help`、命令 `--help` 发现能力；不用 1.8.8 的超长 `list -f json`。本机 Relay 走 `browser`，Kernel 独立登录态走 `agent_browser`。
3. `opencli-browser` 保留 master 的 inspect-before-act、稳定 session、ref 失效后重新定位、结构化错误、优先站点适配器、低成本探查和下载目录隔离；只有依赖本站尚无的 `code_mode` 的批量脚本段落改为顺序调用 `args`。`smart-search` 完整保留站点优先、AI 源选择、限频、结果摘要及分类来源，预检改用短帮助，不发送完整 `list -f yaml`。只读任务使用真实站点或公开示例页验收，不主动修改第三方账号。
4. skill 包不复制整套 OpenCLI 源码；现有 `.local-opencli/adapter-host` 已固定并构建。运行时包是模型操作指南，真正执行仍由 Java `browser`/`agent_browser` 工具调用该命令端。
5. master 的 `skill.max-read-chars` 配置不参与当前 `skill_view` 主文档加载；工具加载完整正文，超长 observation 在执行层按默认 30K 预算落到会话工作区，返回预览及 `workspace_read` 路径。本站按这条实际链路适配，不把原有 16K skill 读取配置误用为 `skill_view` 上限。工作区不可用时执行层保留截断兜底。

## Risks / Trade-offs

- [上游正文包含本站未注册的作者/修复类 skill 和本机 CLI 语法示例] → 在主正文中标明本站工具入口和可用边界；命令语法示例不等于要求 Agent 调用 E2B `bash`。
- [Relay 连接、登录态、站点变动影响真实测试] → 分开记录工具装配、公开站点与需登录站点的实际结果，失败保留原始退出码和 observation。
- [三个 skill 不覆盖编写/修复适配器全流程] → 本阶段定位为现有命令使用；后续确有需求再立项。

## Migration Plan

将同代主文档直接放到 `runtime/skills/<name>/SKILL.md` 并就地适配，来源分类文件放在 `smart-search/references/`，刷新注册器并运行定向与真实 Agent 测试。回滚时移除这三个新包即可恢复原先的模型技能目录，OpenCLI 工具本身不受影响。
