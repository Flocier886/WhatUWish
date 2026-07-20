# Master-Style Skill Runtime Validation

本文件记录 `specs/002-master-style-skill-runtime` 当前实现的验证结果。

## 验证日期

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
