# Tasks: Master 风格 Skill Runtime

**Input**: Design documents from `/specs/002-master-style-skill-runtime/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: 本 feature 明确要求验证 registry、parser、agent-facing skill 工具、脚本执行桥接和 ReAct 主链路，因此任务包含测试。测试任务尽量集中在 skill 板块，避免扩散到全局 agent、memory、ledger 或 RAG。

**Organization**: 任务按用户故事组织，保证每个故事可以独立实现和验证。US1 是 MVP。

## Format: `[ID] [P?] [Story] Description`

- **[P]**: 可并行执行，通常是不改同一文件或不依赖未完成任务。
- **[Story]**: 仅用户故事阶段使用，例如 `[US1]`、`[US2]`。
- 每个任务都包含明确文件路径，方便直接交给实现 agent 执行。

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: 对齐当前 feature 的实现边界和验证入口，不做大规模重构。

- [X] T001 Update feature implementation notes in `docs/skill-runtime-upgrade/README.md` to state that `002-master-style-skill-runtime` is the current default direction and `SkillExecutor` subspace is compatibility-only.
- [X] T002 [P] Add master-style skill package examples and expected layout notes in `runtime/skills/README.md`.
- [X] T003 [P] Add test fixture notes for master-style skill packages in `ai-agent-station-study-app/src/test/resources/skill-fixtures/README.md`.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: 建立所有用户故事共享的 registry、脚本发现、路径保护和配置基础。

**CRITICAL**: 本阶段完成前不要开始用户故事实现，避免后面工具各自重复做路径和脚本解析。

- [X] T004 Extend skill runtime limits and master-style toggles in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/SkillRuntimeOptions.java`.
- [X] T005 [P] Add `SkillScriptDiscoverer` for `scripts/` auto-scan and `scripts.yaml` parsing in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/SkillScriptDiscoverer.java`.
- [X] T006 [P] Extend registered script metadata fields in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/SkillScriptDefinition.java`.
- [X] T007 Update skill path resolution helpers in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/SkillPathGuard.java`.
- [X] T008 Update registry contracts for script lookup and allowed path checks in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/SkillRegistry.java`.
- [X] T009 Update registry implementation to cache master-style script definitions in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/DefaultSkillRegistry.java`.
- [X] T010 [P] Add foundational parser and script discovery tests in `ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/SkillScriptDiscovererTest.java`.

**Checkpoint**: registry 能发现 skill、解析 `SKILL.md`、发现注册脚本，并能拒绝越界路径。

---

## Phase 3: User Story 1 - Agent 按需发现和使用 Skill 包 (Priority: P1) MVP

**Goal**: agent 能列出 skill 摘要，按需读取完整 `SKILL.md`，在 skill 包内读取/列目录/匹配/搜索，并执行注册脚本。

**Independent Test**: 使用一个包含 `SKILL.md`、`references/` 和注册脚本的 fixture，验证 `skill_tool`、skill-scoped 文件工具和 `skill_script_runner_tool` 可以组成完整主链路。

### Tests for User Story 1

- [X] T011 [P] [US1] Add skill summary and detail tests in `ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/SkillToolDiscoveryTest.java`.
- [X] T012 [P] [US1] Add skill-scoped read/list/glob/grep tests in `ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/SkillScopedPathToolTest.java`.
- [X] T013 [P] [US1] Add registered script runner tool tests in `ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/SkillScriptRunnerToolTest.java`.

### Implementation for User Story 1

- [X] T014 [US1] Update `skill_tool` list/detail behavior in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/agent/tool/impl/SkillTool.java`.
- [X] T015 [P] [US1] Add skill-scoped file read tool in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/agent/tool/impl/SkillReadTool.java`.
- [X] T016 [P] [US1] Add skill-scoped directory list tool in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/agent/tool/impl/SkillListDirectoryTool.java`.
- [X] T017 [P] [US1] Add skill-scoped glob tool in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/agent/tool/impl/SkillGlobTool.java`.
- [X] T018 [P] [US1] Add skill-scoped grep tool in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/agent/tool/impl/SkillGrepTool.java`.
- [X] T019 [US1] Add registered script runner agent tool in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/agent/tool/impl/SkillScriptRunnerTool.java`.
- [X] T020 [US1] Register master-style skill tools in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/agent/tool/DefaultToolCollectionFactory.java`.
- [X] T021 [US1] Ensure master-style skill tool results produce clear `llmObservation` and structured output in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/agent/tool/DefaultToolRunner.java`.
- [X] T022 [US1] Add an end-to-end fixture skill with `SKILL.md`, `references/guide.md`, and `scripts/summarize.py` in `runtime/skills/master-style-fixture/`.

**Checkpoint**: US1 可作为 MVP 独立演示：不调用 `skill_execute_tool`，也能完成 skill 发现、说明读取、资料检索和脚本执行。

---

## Phase 4: User Story 2 - 社区 Skill 包可轻量接入 (Priority: P1)

**Goal**: 新增一个社区风格 skill 包时，只靠 `SKILL.md`、可选 `scripts/`、可选 `scripts.yaml` 和资料目录即可被识别和使用。

**Independent Test**: 放入一个仿社区包 fixture，不新增专属 Java 业务类，验证 registry 能发现、展示、读取并执行注册脚本。

### Tests for User Story 2

- [X] T023 [P] [US2] Add community `SKILL.md` front matter parser tests in `ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/SkillMarkdownParserTest.java`.
- [X] T024 [P] [US2] Add community package registry validation tests in `ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/SkillRegistryValidationTest.java`.
- [X] T025 [P] [US2] Add `scripts.yaml` map/list compatibility tests in `ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/SkillPackageParserTest.java`.

### Implementation for User Story 2

- [X] T026 [US2] Update `SKILL.md` front matter parsing as the primary community package entry in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/SkillMarkdownParser.java`.
- [X] T027 [US2] Update `DefaultSkillParser` to merge `SKILL.md`, optional `skill.yaml`, auto-discovered scripts, and `scripts.yaml` into one `SkillDefinition` in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/DefaultSkillParser.java`.
- [X] T028 [US2] Update `SkillDefinition` with master-style manifest, content summary, and script summary accessors in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/SkillDefinition.java`.
- [X] T029 [US2] Add duplicate skill name and invalid package diagnostics in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/DefaultSkillRegistry.java`.
- [X] T030 [P] [US2] Add community-style fixture package with `scripts.yaml` in `runtime/skills/community-script-fixture/`.
- [X] T031 [US2] Document community skill package rules and examples in `runtime/skills/README.md`.

**Checkpoint**: 一个轻量社区包不需要新增专属 Java 类即可被 agent 看见和使用。

---

## Phase 5: User Story 3 - 默认执行路径不再进入 Skill 子空间 (Priority: P2)

**Goal**: 普通 skill 使用默认走 master 风格工具链，旧 `skill_execute_tool` / `SkillExecutor` 只保留为兼容或高级封装入口。

**Independent Test**: ReAct skill flow 中工具调用序列优先出现 `skill_tool`、skill-scoped 工具和 `skill_script_runner_tool`，普通任务不默认调用 `skill_execute_tool`。

### Tests for User Story 3

- [X] T032 [P] [US3] Add tool collection ordering and default exposure tests in `ai-agent-station-study-app/src/test/java/com/flocier/test/domain/llm/DefaultToolCollectionFactoryTest.java`.
- [X] T033 [P] [US3] Add ReAct master-style skill flow test in `ai-agent-station-study-app/src/test/java/com/flocier/test/domain/react/MasterStyleSkillRuntimeFlowTest.java`.

### Implementation for User Story 3

- [X] T034 [US3] Update default tool registration so master-style skill tools are preferred over `skill_execute_tool` in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/agent/tool/DefaultToolCollectionFactory.java`.
- [X] T035 [US3] Reword `skill_execute_tool` description as compatibility or advanced wrapper in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/agent/tool/impl/SkillExecuteTool.java`.
- [X] T036 [US3] Prevent `SkillExecutor` subspace tools from recursively including master-style skill execution entrypoints in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/SkillExecutor.java`.
- [X] T037 [US3] Update ReAct prompt/tool guidance for master-style skill usage in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/agent/react/prompt/ReactPromptTemplateRenderer.java`.

**Checkpoint**: 普通 skill 任务在主 agent 工具链中完成，旧入口仍可用但不再抢默认路径。

---

## Phase 6: User Story 4 - 运行结果保持可追踪和可审计 (Priority: P3)

**Goal**: 轻量化 agent 使用方式的同时，保留脚本执行、产物和失败诊断的结构化结果。

**Independent Test**: 执行成功、失败、超时和产物生成场景，验证用户可见结果和系统结构化记录都完整。

### Tests for User Story 4

- [X] T038 [P] [US4] Add Java structured script result mapping tests in `ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/SkillScriptRunnerResultTest.java`.
- [X] T039 [P] [US4] Add Python script runner timeout, failure, and artifact tests in `ai-agent-station-study-tools-python/app/tests/test_skill_script_runner.py`.

### Implementation for User Story 4

- [X] T040 [US4] Update script runner request mapping for registered scripts in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/agent/tool/impl/SkillScriptRunnerTool.java`.
- [X] T041 [US4] Remove the obsolete `ScriptActionResult` wrapper and keep script execution results on the master-style tool payload in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/agent/tool/impl/SkillScriptRunnerTool.java`.
- [X] T042 [US4] Ensure `skill_script_runner` receives arguments, workspace, output directory, timeout, and returns structured failure information in `ai-agent-station-study-tools-python/app/tools/skill_script_runner.py`.
- [X] T043 [US4] Register or update Python runner metadata for `skill_script_runner` in `ai-agent-station-study-tools-python/app/runtime/registry.py`.
- [X] T044 [US4] Map master-style skill tool outputs into ledger facts and artifact refs in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/agent/tool/DefaultToolRunner.java`.

**Checkpoint**: 成功、失败、超时和产物场景都有可恢复 observation、结构化输出和可追踪产物引用。

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: 收尾验证、文档同步和范围守护。

- [X] T045 [P] Update quickstart validation commands and expected outputs in `specs/002-master-style-skill-runtime/quickstart.md`.
- [X] T046 [P] Add Chinese code comments for newly introduced non-obvious skill runtime classes in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/package-info.java`.
- [X] T047 Run Java skill tests and record results in `docs/skill-runtime-upgrade/master-style-validation.md`.
- [X] T048 Run Python script runner tests and record results in `docs/skill-runtime-upgrade/master-style-validation.md`.
- [X] T049 Run ReAct master-style skill flow validation and record the tool-call sequence in `docs/skill-runtime-upgrade/master-style-validation.md`.
- [X] T050 Review generated/modified task scope and remove accidental changes outside skill runtime, Python skill runner, fixtures, tests, and docs in `docs/skill-runtime-upgrade/master-style-validation.md`.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: 可立即开始。
- **Foundational (Phase 2)**: 依赖 Setup，阻塞所有用户故事。
- **US1 (Phase 3)**: 依赖 Foundational，是 MVP。
- **US2 (Phase 4)**: 依赖 Foundational，可与 US1 部分并行，但最终需要 registry 行为一致。
- **US3 (Phase 5)**: 依赖 US1，因为它要验证默认工具路径。
- **US4 (Phase 6)**: 依赖 US1 的脚本 runner 工具，部分 Python 测试可提前并行。
- **Polish (Phase 7)**: 依赖计划内目标故事完成。

### User Story Dependencies

- **US1 (P1)**: MVP，完成后即可演示 master 风格 skill 基础链路。
- **US2 (P1)**: 与 US1 同优先级，增强社区包接入能力；可在 Foundational 后并行推进。
- **US3 (P2)**: 依赖 US1 的工具链存在，用于收敛旧 `skill_execute_tool` 默认路径。
- **US4 (P3)**: 依赖 US1 的脚本执行入口，用于补齐审计、产物和失败诊断。

### Within Each User Story

- 先写对应测试，确认当前实现无法完整满足。
- 先完成 parser/registry/model，再完成 agent-facing tools。
- 先完成工具返回协议，再接入 prompt/tool collection 默认路径。
- 脚本执行先保证安全和注册脚本约束，再补 artifact/ledger 细节。

### Parallel Opportunities

- T002 和 T003 可并行。
- T005、T006、T010 可并行。
- US1 的 T011、T012、T013 可并行；T015、T016、T017、T018 可并行。
- US2 的 T023、T024、T025、T030 可并行。
- US3 的 T032、T033 可并行。
- US4 的 T038、T039 可并行；Python runner 改动可与 Java result mapping 分支并行。

---

## Parallel Example: User Story 1

```text
Task: "T011 Add skill summary and detail tests in ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/SkillToolDiscoveryTest.java"
Task: "T012 Add skill-scoped read/list/glob/grep tests in ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/SkillScopedPathToolTest.java"
Task: "T013 Add registered script runner tool tests in ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/SkillScriptRunnerToolTest.java"
```

```text
Task: "T015 Add skill-scoped file read tool in ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/agent/tool/impl/SkillReadTool.java"
Task: "T016 Add skill-scoped directory list tool in ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/agent/tool/impl/SkillListDirectoryTool.java"
Task: "T017 Add skill-scoped glob tool in ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/agent/tool/impl/SkillGlobTool.java"
Task: "T018 Add skill-scoped grep tool in ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/agent/tool/impl/SkillGrepTool.java"
```

---

## Implementation Strategy

### MVP First (US1 Only)

1. Complete Phase 1: Setup.
2. Complete Phase 2: Foundational.
3. Complete Phase 3: US1.
4. Stop and validate quickstart Scenario 1-4.
5. Confirm ordinary skill usage works without `skill_execute_tool`.

### Incremental Delivery

1. Foundation ready: registry, parser, script discovery, path guard.
2. US1: agent can discover, read, search, and run registered scripts.
3. US2: community-style package compatibility becomes practical.
4. US3: default path is master-style, old subspace execution becomes compatibility-only.
5. US4: result tracing, artifacts, and failure diagnosis are complete.

### Scope Guard

- Do not implement remote marketplace, online skill installation, skill signing, permission distribution, or multi-skill orchestration in this feature.
- Do not delete `skill_execute_tool` or `SkillExecutor` in this feature.
- Do not rewrite global agent, memory, ledger, RAG, or MCP architecture unless directly required by a listed task.
- New non-obvious classes and tricky path/security logic should include concise Chinese comments.

## Notes

- Total planned tasks: 50.
- MVP task range: T001-T022.
- `[P]` tasks can run in parallel because they target separate files or separate test fixtures.
- Each checkpoint should be validated before moving to the next story.
