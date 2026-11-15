# Skill 发现链路对齐交接（2026-11-14）

OpenSpec：`openspec/changes/align-skill-discovery-with-master/`。本阶段先补运行时能力，OpenCLI 等 skill 包同步另行进行。参考源码以 `D:\JavaStudy\ai-agent-master-02\ai-agent-master` 当前 `e4a51869736ff2073678aa705ec7f20a61478342` 为准。

## 已验证的完成事实

- 本站新增 `skill_view` 和 `skills_search`。`skills_search` 搬用参考项目名称、描述、标签的匹配优先级，默认返回 10 项、最多 25 项，不返回正文；`skill_view` 复用本站已有 `skill_tool` 和 `skill_read_tool` 的读取与包内路径检查。旧入口继续可用。
- 主 Agent system prompt 会在 `skill_view` 可用时注入一次预算化 `<available_skills>` 索引，默认上限 6000 字符。目录超过预算或 200 项时提示用 `skills_search` 检索完整注册目录；工具 schema 不再重复装入前 20 项详情。分类可由 `SKILL.md` front matter 或 `skill.yaml` 提供，缺省为 `general`。
- `skill_view` 的模型可见正文沿用 `maxReadChars` 上限，不再受到旧 `skill_tool` observation 的 8000 字预览限制。包内文件读取和越界路径拒绝已验证；旧读取工具对超长单行可能越过 `maxReadChars` 的问题已修复。
- `openspec validate align-skill-discovery-with-master --strict` 通过。显式设置 `-DskipTests=false` 后，定向测试 20 项、现有 skill 回归 11 项，共 31 项通过，无失败。测试覆盖后部 skill 检索、搜索不泄露正文、索引预算、实际 Agent system 消息、旧工具注册及 skill 文件路径。
- 真实 Java `dev` Agent 验收通过：`react-runtime` Run `9e87028a-4853-4f83-b2be-21d671fa55d7`、Session `cdfc29ff-de68-4623-9fa5-78cb1449f880`。模型先调用 `skills_search` 找到 `github-deep-research`，再调用 `skill_view` 读取 `SKILL.md`；两个工具结果均为 `SUCCEEDED`，Run 为 `COMPLETED`，最终正确概括 GitHub API 和发现阶段，未调用网页搜索或脚本。本轮临时启动的 Java 进程已停止。

## 属于本阶段但尚未完成

- 本阶段任务 6/6 已完成，但用户最终审核和验收尚未进行；本次真实任务明确要求先搜索。同步大量 skill 包后，还应验证模型对未点名 skill 的自然发现效果，不能仅凭这次显式搜索任务推断所有包的选择质量。

## 执行中发现但不属于本阶段

- 本站当前 `runtime/skills` 注册了 4 个包。参考项目新版 OpenCLI 等 skill 包尚未同步，下一阶段需选择包并逐个核对其运行前提、调用工具名和脚本依赖。运行时能力到位不等于这些包已经可用。
- 本站尚无参考项目的会话级 skill 禁用状态；当前目录只包含注册中心已启用的包。本次未引入额外状态面板或多用户约束。
- 临时 Java 实例启动时，MCP `mcpId=5006` 初始化超时后被隔离；Browser Relay 的现有连接令牌被拒绝。这两项未阻止 skill 发现验收，不属于本阶段改动。

## 已修复且不应重复挂账的中间故障

- 首次 Maven 命令返回成功但项目默认 `skipTests=true`，并没有运行测试；此后显式设置 `-DskipTests=false`，以 Surefire 实际计数为准。
- 首次实际回归有 2 项旧断言仍检查此前提示词措辞和旧模板工具列表；已按当前提示词合同更新断言，复测通过。
- 首次真实 HTTP 调用误走旧 `/api/v1/agent/auto_agent`，旧 Agent 的 ChatClient `3101` 未注册。改走当前正式 `/api/v1/runtime-events/run`、`agentId=react-runtime` 后真实测试通过；旧接口故障不属于本阶段。
