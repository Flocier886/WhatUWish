# Quickstart: Master 风格 Skill Runtime 验证指南

本指南用于验证本轮 skill runtime 是否已经切换到 master 风格的默认使用方式。它不是实现代码清单，具体任务拆分由后续 `/speckit.tasks` 生成。

## Prerequisites

- Java 主工程可以运行单元测试。
- Python 工具服务依赖已安装，pytest 可运行。
- 当前 feature 指向 `specs/002-master-style-skill-runtime`。
- `runtime/skills` 下至少存在一个包含 `SKILL.md` 的示例 skill 包。

## Scenario 1: Skill 摘要发现

**目标**: 验证 agent 初始阶段能看到 skill 摘要，但不会默认加载所有完整说明书。

**步骤**:

1. 准备至少 2 个 skill 包，每个包包含 `SKILL.md` 的 `name` 和 `description`。
2. 调用 `skill_tool` 空参数。
3. 检查返回结果包含 skill 名称、描述、脚本数量或摘要信息。
4. 确认返回结果不包含所有 skill 的完整 Markdown 正文。

**Expected Outcome**:

- agent 能根据摘要判断可用 skill。
- 初始上下文保持轻量。

## Scenario 2: 读取单个 Skill 说明书

**目标**: 验证 agent 能按需读取某个 skill 的完整 `SKILL.md`。

**步骤**:

1. 选择一个已注册 skill。
2. 调用 `skill_tool`，传入 `skill_name`。
3. 检查返回结果包含完整说明、base path 提示和脚本摘要。

**Expected Outcome**:

- 单个 skill 的完整说明可供模型继续推理。
- 未知 skill 会返回“先列出可用 skill”的恢复提示。

## Scenario 3: Skill 包内资料检索

**目标**: 验证 agent 能在 skill 包范围内列目录、匹配文件和搜索内容。

**步骤**:

1. 在示例 skill 包中准备 `references/guide.md`。
2. 调用 `skill_list_directory_tool` 查看 `references`。
3. 调用 `skill_glob_tool` 匹配 `**/*.md`。
4. 调用 `skill_grep_tool` 搜索 guide 中的关键词。
5. 调用 `skill_read_tool` 读取匹配文件的指定行范围。

**Expected Outcome**:

- 所有返回路径都是相对 skill 包的路径。
- 读取和搜索不会越过 skill 根目录。
- 大文件或过多结果会有截断提示。

## Scenario 4: 注册脚本执行

**目标**: 验证 agent 只能执行已注册脚本，并能收到结构化结果和产物引用。

**步骤**:

1. 在示例 skill 包中准备 `scripts/summarize.py`。
2. 通过 `scripts.yaml` 声明 `summarize` 脚本，或确认自动扫描能发现该脚本。
3. 调用 `skill_script_runner_tool`，传入 `skill_name`、`script_name`、`arguments` 和 `timeout_seconds`。
4. 检查返回结果包含 `success`、`status`、`summary`、`stdout`、`stderr` 和 `artifactRefs`。

**Expected Outcome**:

- 脚本成功时，agent 能基于输出回答用户。
- 如果脚本生成文件，结果中包含可追踪产物引用。
- 请求未注册脚本时返回结构化拒绝，不执行任意路径。

## Scenario 5: 默认不进入 Skill 子空间

**目标**: 验证普通 skill 使用路径不再依赖旧 `skill_execute_tool` / `SkillExecutor` 子空间执行。

**步骤**:

1. 发起一个需要使用 skill 的 ReAct 任务。
2. 观察工具调用序列。
3. 确认主流程使用 `skill_tool`、skill-scoped 文件工具和 `skill_script_runner_tool`。
4. 确认没有默认调用 `skill_execute_tool`。

**Expected Outcome**:

- 普通 skill 任务在主 agent 工具链中完成。
- 旧执行入口只作为兼容或明确指定场景存在。

## Scenario 6: 错误和恢复

**目标**: 验证异常场景不会中断主 agent 会话。

**步骤**:

1. 请求读取 `../outside.txt`。
2. 请求执行不存在的 `script_name`。
3. 让一个脚本返回非零退出码。
4. 让一个脚本超时。

**Expected Outcome**:

- 每个异常都返回结构化失败信息。
- `llmObservation` 包含可恢复建议。
- 主 agent 会话继续运行。

## Suggested Test Commands

```powershell
mvn -s .mvn-temp-settings.xml -pl ai-agent-station-study-app -am -DskipTests compile test-compile
```

```powershell
mvn -s .mvn-temp-settings.xml -pl ai-agent-station-study-app -am "-Dtest=SkillMarkdownParserTest,SkillScriptDiscovererTest,SkillToolDiscoveryTest,SkillScopedPathToolTest,SkillScriptRunnerToolTest,SkillScriptRunnerResultTest,DefaultToolCollectionFactoryTest,MasterStyleSkillRuntimeFlowTest" "-Dsurefire.failIfNoSpecifiedTests=false" "-Dsurefire.skipTests=false" test
```

注意：当前 `ai-agent-station-study-app/pom.xml` 的 surefire 配置显式包含 `<skipTests>true</skipTests>`，因此目标测试命令会完成编译但实际测试执行阶段会显示 `Tests are skipped.`。除非专门调整 POM，否则不要把 Java 测试执行视为已通过。

```powershell
cd ai-agent-station-study-tools-python
python -m pytest app/tests/test_skill_script_runner.py
```

端到端验证可在实现阶段补充 live test，建议命名为 `MasterStyleSkillRuntimeFlowTest`，用于确认 ReAct 主链路默认不进入旧 skill 子空间。
