# Master-Style Skill Runtime Validation

本文件记录 `specs/002-master-style-skill-runtime` 当前实现的验证结果。

> **当前状态（2026-09-01）：master-style Skill Runtime 已完成确定性 Java/Python 回归，并使用从 master
> 迁入的 `github-deep-research` 完成自然语言触发、说明书读取、注册脚本执行、Ledger、Live SSE 和 History
> Replay 的真实 ReAct 验收。**

## 2026-09-01 已验证的完成事实

- `github-deep-research` 与 master 保持同一 `SKILL.md + scripts/github_api.py + assets/report_template.md`
  包结构；本项目只把原先的任意路径脚本调用说明适配为 `skill_name + script_name + argv` 注册脚本调用，并补充中文
  自然语言触发描述，脚本和报告模板主体未改。
- 新增 `CommunitySkillCompatibilityTest`，直接对真实社区包验证 Registry 发现、完整 `SKILL.md`、
  `github_api.py` 自动注册、模板读取、目录浏览、Glob 和 Grep，不再只依赖内部 fixture。
- Java Skill/Tool 组合回归真实执行 `32 tests, 0 failures, 0 errors, 0 skipped`，覆盖 Registry、Parser、路径边界、
  ToolCollection 注入、ReAct prompt、脚本结果与全部 master-style Skill 工具的 Ledger 来源分类。
- Python `app/tests/test_skill_script_runner.py` 真实执行 `16 passed`；除成功、参数错误、依赖阻塞、超时和越界拒绝外，
  还覆盖 Python、Node、Shell、PowerShell、BAT 的命令构造，以及 Node、Shell、PowerShell、BAT 实际执行路径。
- 当前工作树重新执行 `mvn -o -DskipTests package`，8 个 Maven reactor 模块全部 `SUCCESS`。
- 修复 `DefaultToolRunner` 只把旧 `skill_tool/skill_execute_tool` 识别为 Skill 来源的遗漏；
  `skill_read_tool`、`skill_list_directory_tool`、`skill_glob_tool`、`skill_grep_tool` 和
  `skill_script_runner_tool` 现在同样以 `sourceType=skill` 落账。

## 2026-09-01 真实社区 Skill 验收

- 用户只提供 GitHub 仓库 URL 和自然语言分析要求，没有提供工具名；模型自行命中 `github-deep-research`，依次调用
  `skill_tool` 和 `skill_script_runner_tool`。
- `skill_tool` 返回完整技能说明、自动发现的 `github_api` Python 脚本和报告模板资产；模型随后按说明以
  `argv=["openai", "openai-python", "summary"]` 真实执行社区脚本。
- GitHub API 返回仓库定位、语言、Stars、Forks、Issue、贡献者和最新 Release 等数据，模型基于 observation
  完成最终回答，没有绕过 Skill 改用普通网页搜索。
- 修复后验收 Run 为 `0e8a4a24-8392-4ea2-badc-c325b0e2d5a3`；Live SSE 共 17 个事件，`sequence=1..17`
  连续，两个 Tool Result 均为 `SUCCEEDED`，最终 `RUN_COMPLETED`。
- MySQL Tool Ledger 中两个调用均为 `tool_type=skill/status=success`，响应载荷 `sourceType=skill`；History
  Replay 能重建两个工具的开始与成功结果事件。

## 尚未完成项及完成条件

- 本次真实 Run 按用户要求只执行一轮 GitHub API 基础信息采集，没有真实跑完 Skill 中四轮全网调研、长报告写入和
  Artifact 交付。完成条件：面试后选择一个稳定仓库执行完整 research workflow，并验证最终 Markdown Artifact、
  Live 文件事件和 Replay 文件交付；这不影响当前 master-style 发现、读取和脚本执行主链已通过。
- OpenSpec `add-skill-runtime-foundation` 仍保留旧 Workflow 入口 Skill 注入任务；当前正式默认 ReAct 链不依赖它，
  且 `workflowEnabled=false`。只有重新启用旧 Workflow 产品入口时才应完成该项。

## 发现但不属于本次修复的问题

- OpenSpec `add-skill-runtime-foundation` 是早期规划遗留，当前缺少 delta spec，因此
  `openspec validate add-skill-runtime-foundation` 会报告 `No deltas found`；master-style 当前权威规格实际在
  `specs/002-master-style-skill-runtime`。应在后续规格治理时补 delta 或整理旧变更，不能误报为本次 Skill 运行失败。
- 本次 History Replay 返回 `dataIncomplete=true`，但 Skill Tool Invocation、observation、调用身份和终态均完整；
  该标记来自既有通用 Replay 对合成 `RUN_COMPLETED` 的语义，不是 Skill 结果丢失，应在 Replay 产品语义阶段处理。

## 已修复且不应重复挂账的中间问题

- 2026-07-15 的历史命令受 Surefire 跳过配置影响，只完成测试源码编译；本次通过显式
  `-DskipTests=false` 已真正执行 Java 用例，不再属于未验证状态。
- 首次真实社区 Skill Run 暴露 `skill_script_runner_tool` 被归类为 `sourceType=java`；现已补齐所有
  master-style Skill 工具的统一来源分类，并通过组合回归及修复后真实 Run 双重验证。

## 2026-07-15 历史验证

- 2026-07-15

## Java 编译与测试源码编译

命令：

```powershell
mvn -s .mvn-temp-settings.xml -pl ai-agent-station-study-app -am -DskipTests compile test-compile
```

结果：

- BUILD SUCCESS。
- Java 主代码编译通过。
- `ai-agent-station-study-app` 测试源码编译通过，共编译 56 个 test source files。

## Java 目标测试执行

命令：

```powershell
mvn -s .mvn-temp-settings.xml -pl ai-agent-station-study-app -am "-Dtest=SkillMarkdownParserTest,SkillScriptDiscovererTest,SkillToolDiscoveryTest,SkillScopedPathToolTest,SkillScriptRunnerToolTest,SkillScriptRunnerResultTest,DefaultToolCollectionFactoryTest,MasterStyleSkillRuntimeFlowTest" "-Dsurefire.failIfNoSpecifiedTests=false" "-Dsurefire.skipTests=false" test
```

结果：

- BUILD SUCCESS。
- `ai-agent-station-study-app` 的 surefire 阶段输出 `Tests are skipped.`。
- 原因是 `ai-agent-station-study-app/pom.xml` 中 `maven-surefire-plugin` 显式配置了 `<skipTests>true</skipTests>`。
- 本轮未修改 POM 跳过策略，避免为了验证而扩大构建配置影响面。

## Python runner 测试

命令：

```powershell
cd ai-agent-station-study-tools-python
python -m pytest app/tests/test_skill_script_runner.py
```

结果：

- 5 passed。
- 覆盖成功执行、参数错误、依赖阻塞、超时和路径越界拒绝。

## 清洗结果

本轮代码清洗后，master-style 主路径只保留 `SkillScriptDefinition` 作为注册脚本模型，不再保留旧的 `SkillAction`、`ScriptActionResult`、`ArtifactReference`、`SkillScriptActionExecutor`、`SkillScriptRunnerClient` 等子空间脚本 action 链路对象。

保留的 Java 主路径是：

- `SkillDefinition` / `SkillRegistry` / `DefaultSkillRegistry`
- `DefaultSkillParser` / `SkillMarkdownParser` / `SkillYamlParser` / `SkillScriptDiscoverer`
- `SkillPathGuard` / `SkillScriptDefinition`
- agent-facing tools: `SkillTool`、`SkillReadTool`、`SkillListDirectoryTool`、`SkillGlobTool`、`SkillGrepTool`、`SkillScriptRunnerTool`

`SkillExecutor` 和 `skill_execute_tool` 仅保留为兼容或高级封装入口，不再承载注册脚本 action 分支。

## ReAct master-style 工具路径

已通过测试源码覆盖以下约束：

- `DefaultToolCollectionFactoryTest`：master-style skill 工具默认注入，并且默认不注入旧 `skill_execute_tool`。
- `MasterStyleSkillRuntimeFlowTest`：ReAct prompt 渲染时追加普通 skill 优先使用 master-style 工具链的提示。

由于 Java 测试执行被 POM 跳过，本项当前属于“测试源码已编译，可执行性受 surefire 配置限制”。

## 范围审查

本轮改动聚焦以下范围：

- Java skill runtime、registry、parser、path guard、agent-facing skill tools。
- Python `skill_script_runner`。
- `runtime/skills` fixture。
- skill 相关测试。
- `docs/skill-runtime-upgrade` 和 `specs/002-master-style-skill-runtime` 文档。

未引入远程 skill 市场、在线安装、签名校验、权限分发、多 skill 编排，也未删除旧 `skill_execute_tool` / `SkillExecutor`。
