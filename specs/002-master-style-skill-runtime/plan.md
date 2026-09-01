# Implementation Plan: Master 风格 Skill Runtime

**Branch**: `002-master-style-skill-runtime` | **Date**: 2026-07-15 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/002-master-style-skill-runtime/spec.md`

## Summary

本功能将当前 skill 体系的默认 agent 交互方式调整为接近 `ai-agent-master` 的轻量模型：skill 以 `SKILL.md` 为主说明书，以本地 skill 包为注册单位，以一组 skill-scoped 工具支持读取、列目录、匹配、搜索和注册脚本执行。现有 `skill_execute_tool` / `SkillExecutor` 子空间执行链路不作为本轮默认路径，保留为兼容或后续高级优化入口。

技术策略是复用当前项目已有的 Java 主链路、Python tool runtime、ledger/artifact 记录能力，新增或调整 agent-facing skill 工具层，使模型能在主 agent 链路中按需读取 skill 包、搜索参考资料并执行注册脚本。治理能力保留在后台记录和结构化结果中，不让 agent 默认进入黑盒式 skill 子空间。

## Technical Context

**Language/Version**: Java 21 / Spring Boot 主工程；Python 3.x 工具服务。

**Primary Dependencies**: Java 侧复用现有 agent runtime、tool runtime、skill registry、ledger/artifact 结构；Python 侧复用现有 `file_read`、`directory_list`、`file_search`、`skill_script_runner` 等原子工具能力。

**Storage**: skill 包来自配置的本地目录；运行记录继续通过现有 ledger/artifact 机制沉淀；本轮不引入新的持久化存储类型。

**Testing**: Java 单元测试和集成测试覆盖 registry、parser、agent-facing skill 工具、脚本执行桥接；Python pytest 覆盖脚本运行器边界；端到端或 live 测试验证 ReAct 主链路使用 skill。

**Target Platform**: 本地开发和服务端运行环境，支持 Java 主服务与 Python 工具服务协作。

**Project Type**: 多模块后端 agent 应用，包含 Java 主工程和 Python 工具服务。

**Performance Goals**: agent 初始工具上下文只暴露 skill 摘要，不默认加载全部 `SKILL.md` 和 references；在至少 10 个 skill 包环境下保持摘要可读、选择成本可控。

**Constraints**: 所有 skill 文件访问必须限制在注册 skill 根目录内；脚本执行只能来自注册脚本；默认 agent 路径不得进入独立 skill 子空间；旧执行入口不得污染新默认提示和工具选择。

**Scale/Scope**: 本轮覆盖本地/配置目录下的社区风格 skill 包，支持 `SKILL.md`、`scripts/`、`scripts.yaml`、`references/`、`assets/`、`tools/` 等常见结构；远程市场、在线安装、权限分发和复杂多 skill 编排不纳入本轮。

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **Structured Fact First**: PASS。脚本执行和 skill 工具调用仍需返回结构化状态、输出摘要、产物引用和可审计记录；轻量化只影响 agent-facing 交互，不取消后台事实沉淀。
- **Clear Layer Boundaries**: PASS。Java 主工程负责 skill 注册、路径边界、工具暴露、主链路记录；Python 工具服务负责原子文件能力和受控脚本执行；skill 包负责说明书、资料和脚本。
- **Protocol Before Convenience**: PASS。计划将 `skill_tool`、skill-scoped 文件工具、`skill_script_runner_tool` 的输入输出契约明确为稳定协议，避免只靠 prompt 暗约定。
- **Ledger and Memory Are First-Class**: PASS。运行结果仍保留 ledger/artifact 接入点，但不把 ledger 模型变成 agent 使用 skill 的前置负担。
- **Controlled Evolution Over One-Off Patches**: PASS。本轮将旧子空间执行入口降为兼容层，避免继续在其上叠加复杂度；新增能力围绕社区 skill 包通用结构建设。
- **Documentation Language**: PASS。计划、研究、数据模型、契约、quickstart 默认使用简体中文，技术标识保持英文。

## Project Structure

### Documentation (this feature)

```text
specs/002-master-style-skill-runtime/
|-- plan.md
|-- research.md
|-- data-model.md
|-- quickstart.md
|-- contracts/
|   |-- skill-tools.md
|   |-- skill-package.md
|   `-- script-runner.md
`-- tasks.md
```

### Source Code (repository root)

```text
ai-agent-station-study-domain/
`-- src/main/java/com/flocier/domain/agent/runtime/
    |-- agent/tool/
    |   |-- DefaultToolCollectionFactory.java
    |   |-- ToolCollection.java
    |   `-- impl/
    |       |-- SkillTool.java
    |       |-- SkillExecuteTool.java
    |       |-- SkillReadTool.java
    |       |-- SkillListDirectoryTool.java
    |       |-- SkillGlobTool.java
    |       |-- SkillGrepTool.java
    |       `-- SkillScriptRunnerTool.java
    `-- skill/
        |-- SkillDefinition.java
        |-- SkillScriptDefinition.java
        |-- SkillRegistry.java
        |-- DefaultSkillRegistry.java
        |-- SkillMarkdownParser.java
        |-- SkillScriptDiscoverer.java
        `-- SkillPathGuard.java

ai-agent-station-study-tools-python/
`-- app/
    |-- tools/
    |   `-- skill_script_runner.py
    `-- tests/
        `-- test_skill_script_runner.py

runtime/
`-- skills/
    |-- README.md
    |-- community-script-fixture/
    `-- <future-community-skill>/

ai-agent-station-study-app/
`-- src/test/java/com/flocier/test/domain/skill/
    |-- SkillToolDiscoveryTest.java
    |-- SkillScopedPathToolTest.java
    |-- SkillScriptRunnerToolTest.java
    `-- MasterStyleSkillRuntimeFlowTest.java
```

**Structure Decision**: 在现有多模块结构内演进，不新增独立服务或新模块。Java domain 保持 skill 注册、agent-facing 工具和脚本桥接；Python tools 保持脚本执行原子能力；`runtime/skills` 作为本地社区风格 skill 包目录。

## Phase 0 Research

见 [research.md](./research.md)。研究结论已解决本轮架构关键选择：默认采用 master 风格 agent-facing 工具模型；旧 `skill_execute_tool` 保留兼容但不再作为默认推荐；脚本执行采用注册脚本名和路径保护；本轮优先本地社区包，不做远程 marketplace。

## Phase 1 Design

见以下产物：

- [data-model.md](./data-model.md)
- [contracts/skill-tools.md](./contracts/skill-tools.md)
- [contracts/skill-package.md](./contracts/skill-package.md)
- [contracts/script-runner.md](./contracts/script-runner.md)
- [quickstart.md](./quickstart.md)

## Post-Design Constitution Check

- **Structured Fact First**: PASS。契约要求工具返回 `llmObservation`、`structuredOutput`、`ledgerFacts` 和 `artifactRefs` 的可映射信息。
- **Clear Layer Boundaries**: PASS。设计将 agent-facing skill 工具与后台兼容执行链路分离，避免 `SkillExecutor` 子空间成为默认路径。
- **Protocol Before Convenience**: PASS。已为 skill 包、工具输入输出、脚本运行请求和响应形成契约文档。
- **Ledger and Memory Are First-Class**: PASS。结果记录作为工具返回和 ledger/artifact 消费者的稳定输出，不影响模型按需读取和执行。
- **Controlled Evolution Over One-Off Patches**: PASS。任务边界聚焦 skill 板块，不要求重做全局 agent、memory、ledger 或 RAG。
- **Documentation Language**: PASS。所有本轮计划产物均使用简体中文，技术标识保留英文。

## Complexity Tracking

无宪章违规项。本轮复杂度主要来自兼容旧 `SkillExecutor` 链路，但计划将其收敛为兼容路径，不作为新增复杂主链路。
