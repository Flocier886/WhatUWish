# Skill 运行时替代迁移交接（2026-11-14）

OpenSpec：`openspec/changes/migrate-legacy-skill-tools-to-master-runtime/`。参考项目为 `D:\JavaStudy\ai-agent-master-02\ai-agent-master`。本阶段只迁移运行时入口，不同步新的 skill 包，也不删除历史调用的兼容实现。

## 已验证的完成事实

- 主 Agent 默认 skill 工具已改为 `skills_search`、`skill_view`、`workspace_list/glob/grep/read/write/edit` 和 `bash`。原 `skill_tool`、`skill_read_tool`、`skill_list_directory_tool`、`skill_glob_tool`、`skill_grep_tool`、`skill_script_runner_tool` 六个 Java 实现均标记 `@Deprecated`，不再默认注入；显式兼容配置仍可创建它们。
- `skill_view` 按需从注册包读取 `SKILL.md` 或附件，给出 `skills/<name>/` 路径、附属文件和脚本命令。`workspace_*` 可用 `skills/` 虚拟路径读写技能库，同时保留会话 `inputs/outputs/` 边界；后台 skill review 改走新文件入口，保留读后编辑版本检查和注册刷新。
- 主 Agent、索引、后台 review 提示词和本地示例 skill 已改为新工具合同。`github-deep-research` 包内旧脚本调用说明也已换成 `bash` 命令。Python bash 对 local 库视图和 E2B 按命令同步技能脚本的链路已核对。
- Java 定向回归 31 项通过，Python `test_bash_sandbox.py` 与 `test_code_execution.py` 共 23 项通过；覆盖默认旧入口退出、虚拟路径操作与越界、review 的读写改闭环、沙箱脚本执行。`openspec validate migrate-legacy-skill-tools-to-master-runtime --strict` 通过。
- 真实 `dev` 模型 `gpt-6-sol`、正式 `react-runtime` 工作流、现有 E2B 配置下，Run `5d113b45-48f7-449c-8aef-93f280220741` 和 `ab376bba-99eb-4edc-8740-025bd63446fe` 均完成。模型实际调用 `skill_view`、`workspace_read`、`bash`，脚本退出码 0，`outputs/summary.txt` 自动登记为 Artifact；LiveTest 2/2 通过，未调用六个旧入口。此前 skill 发现阶段的真实 Run `9e87028a-4853-4f83-b2be-21d671fa55d7` 已验证 `skills_search → skill_view`，本阶段的定向测试再次验证搜索工具和索引合同。

## 属于本阶段但尚未完成

- OpenSpec 实施任务 8/8 已完成；用户最终代码审核和产品验收尚未进行。真实测试验证了示例 skill 的脚本与交付，不等于每个第三方 skill 包的依赖和脚本都已验收。

## 执行中发现但不属于本阶段

- `SkillReviewLiveTest` 的后台真实模型长流程未在本轮启用；review 的新工具白名单、读后编辑与刷新已由定向 ReAct 测试验证。后续若做后台复盘专项验收，应按该测试的显式开关执行。
- 本轮使用当前配置的 E2B 后端完成脚本测试；local 后端由 Python 真实子进程测试覆盖。多用户 skill 管理、额外 skill 包同步与生产部署策略仍按各自阶段处理。

## 已修复且不应重复挂账的中间故障

- 系统默认 Python 缺项目依赖，测试改用项目 `.venv` 后通过。
- LiveTest 初始使用模拟 Servlet 环境，Browser Relay 的 WebSocket 容器无法创建；改为随机端口真实容器。
- LiveTest 初始 session ID 超过数据库字段长度，固定 request ID 又导致复测冲突；测试现使用符合长度的随机 ID。
- 初版 LiveTest 强制要求模型调用 `skills_search`。当索引已给出准确 skill 名称时，模型直接 `skill_view` 是有效发现路径；调整断言后正式真实验收通过。
