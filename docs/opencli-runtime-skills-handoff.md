# OpenCLI 运行时技能包交接（2026-11-14）

对应变更：`openspec/changes/add-opencli-runtime-skills/`。本阶段把 OpenCLI 的使用指导接入现有 skill 发现与按需读取链路；实际执行继续使用 4C 已有的 `browser`、`agent_browser` 和本机固定版 OpenCLI 1.8.8。

## 已验证的完成事实

- 核对 GitHub OpenCLI README、参考项目与本站固定命令端。GitHub 当前 README 描述 2.x 命令合同；本站 `.local-opencli/adapter-host` 与参考项目 `adapter-host` 同属 1.8.8。本阶段保留固定版本，不直接照搬 2.x 示例。
- 以参考项目 `adapter-host/skills` 的 `opencli-usage`、`smart-search` 和参考项目 `runtime/skills/opencli-browser` 的完整正文为底稿，直接放在本站三个 `runtime/skills/<name>/SKILL.md` 中并就地适配。仅 `smart-search/references` 保留八个来源分类资料，八个文件与参考项目 SHA-256 一致；不再有 `references/upstream.md`。适配包括 `browser`/`agent_browser` 的 argv 入口、本机 Relay 与 Kernel 独立登录态、短帮助预检，以及将本站尚无的 `code_mode`/shell 链式调用改为顺序浏览器调用。原文的搜索路由、浏览器命令、错误处理、下载隔离等主体仍在主文档。
- `OpenCliRuntimeSkillsTest`、`SkillRegistryTest`、`SkillDiscoveryAlignmentTest` 共 7 项通过，覆盖技能注册、主文档直接读取、关键章节和八个 `smart-search` 分类资料的按需读取；检查不再残留 `upstream.md` 或 `Bash(opencli:*)` 声明。固定 CLI 的版本、短帮助和 `hackernews` 命令帮助已直接核验；`hackernews search OpenCLI` 直接返回真实帖子。
- 修正主文档后，真实 `ReactAgentWorkflowExecuteStrategy` 工作流使用项目已有模型配置重新运行，`OpenCliSkillsLiveTest` 3/3 通过。Run `76b8743d-679e-4571-b246-e0111743c3ad`：模型通过 `skills_search` 找到并直接读取 `smart-search/SKILL.md`，经 `agent_browser` 搜索 Hacker News，返回带标题和链接的帖子。Run `cdf37dff-491a-4b5c-9579-bfcdafeb8023`：直接读取 `opencli-browser/SKILL.md`，在 Kernel 浏览器打开 `https://example.com/` 并读取包含 `title: Example Domain` 的页面状态。Run `06bf2a59-058f-4442-accd-37487698c9dd`：直接读取搜索指导，查 Hacker News 命令帮助后执行 `search OpenCLI` 与 `read 47396702`，获得原帖和评论。三条都有真实工具 observation，不是只查帮助或只跑 CLI 自检。
- 本阶段无新 API、数据库迁移或私密配置；本机 `.local-opencli/` 已下载构建，继续由现有开发配置调用。OpenSpec 严格校验与定向差异检查通过。

## 属于本阶段但尚未完成

实现任务 5/5 已完成。用户在前端的最终验收及提交/归档尚未进行，不能据此视为用户验收完成。

## 执行中发现但不属于本阶段解决范围

- 本次真实 Agent 验证走已配置的 Kernel `agent_browser`，只覆盖公开 Hacker News 与 `example.com`；本机 Relay 当时不在线，未声称本机 `browser` 实测通过。需登录的 X、Reddit 等站点也未在本次验证，其可用性仍依赖各自浏览器登录态和站点变化。
- GitHub OpenCLI 2.x 与本站固定 1.8.8 命令合同不同。升级 CLI、浏览器扩展和适配器需要单独核对，不能仅替换包版本。上线部署时需提供可执行的同版本 OpenCLI，并配置现有 Relay 或 Kernel 入口；skill 文档本身不会安装浏览器扩展或创建登录态。
- 先前将 `skill.maxReadChars: 16000` 误作 `skill_view` 必须截断的上限，与参考项目的实际读取链路不符；此项已在后续修正中处理，见下节。

## 长文档读取链路修正（2026-11-14）

- 参考项目虽然配置了 `skill.max-read-chars: 12000`，但 `SkillViewTool` 经 `DefaultSkillLoader` 读取完整正文，并没有用该配置截断。超长 observation 在执行层按默认 30K 预算保存到会话工作区，模型拿到预览和续读路径。
- 本站移除 `skill_view` 的 16K 主文档及附属文件截断；结构化结果保留全文。工具执行层对超长 observation 保存全文到 `.cute/observations/`，返回预览和 `workspace_read` 路径；`workspace_grep/glob/list` 与 `WebSearch` 使用 20K 预算，其余工具默认 30K。原有 `skill.maxReadChars` 仍供旧技能读取配置使用，不再决定新版 `skill_view` 的正文长度。
- 定向回归实际执行 13 项，覆盖技能发现、OpenCLI 三份主文档、附属文件、ReAct 上下文及长正文落盘后 `workspace_read` 读到末尾；未把仅编译或跳过测试的 Maven 运行计入验证。
- 使用开发环境真实模型和 Kernel `agent_browser` 重跑 `OpenCliSkillsLiveTest`，3/3 通过：Run `f88010be-6fd7-44e1-ad53-1f54653c776e` 由 `smart-search` 路由 Hacker News 并读取帖子；Run `82d5cf32-625d-44eb-a613-2d96c72d3087` 在收到超长 `skill_view` 的 `.cute/observations/` 路径后，主动用 `workspace_grep` 查找浏览器命令，打开 `example.com` 并读取页面状态；Run `4e6055e9-def0-48c5-b58e-cff92a48c2c5` 查找并读取 Hacker News 帖子。三条均由真实 Agent 工作流、工具 observation 与终稿断言验证；OpenSpec 严格校验通过。

## 已修复且不应重复挂账的中间故障

- 初版文档测试把“不要输出完整 `list -f json/yaml`”的否定提示误判为违规要求，已移除脆弱的字符串断言。
- 真实页面测试初版把 `browser research state` 的 `state` 当成第二个 argv，尽管 observation 已返回 `Example Domain` 仍误报失败。已按浏览器命令的第三个 argv 修正，完整三条真实测试重跑通过。
- 项目 Surefire 2.6 不支持本次使用的单方法筛选语法；该次运行执行了 0 个测试，随后以完整测试类重新运行并通过，未将空跑计为验收。
- 初版错误地把三份原文放进 `references/upstream.md`，再自行编写短主文档，使 Agent 必须额外读取原文，而且遗漏了 `smart-search` 的八个分类资料。现已将完整正文搬回主 `SKILL.md` 就地适配，补齐分类资料并重跑真实工作流；这一中间设计不应继续作为最终结构。
