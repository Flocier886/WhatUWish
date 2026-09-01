# Tasks: Skill Runtime Upgrade

**Input**: Design documents from `/specs/001-skill-runtime-upgrade/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: Included because the feature specification and plan require parser, registry, script action, compatibility, agent selection, ledger, memory, replay and disabled-runtime validation.

**Organization**: Tasks are grouped by user story to enable independent implementation and testing.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel because it touches different files and does not depend on incomplete tasks in the same phase.
- **[Story]**: User story label for story phases only.
- Every task includes an exact file path.

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Prepare shared fixtures, documentation traceability, and package structure for skill runtime upgrade.

- [X] T001 Create `docs/skill-runtime-upgrade/README.md` summarizing implementation scope and linking to `specs/001-skill-runtime-upgrade/plan.md`
- [X] T002 [P] Create package marker and overview in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/package-info.java`
- [X] T003 [P] Create test package marker in `ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/package-info.java`
- [X] T004 [P] Create Python script runner fixture package marker in `ai-agent-station-study-tools-python/app/tests/skill_fixtures/__init__.py`
- [X] T005 Create community fixture root documentation in `runtime/skills/README.md`
- [X] T006 Add shared fixture README for scriptable skills in `runtime/skills/community-script-fixture/README.md`
- [X] T007 Add native scriptable skill instruction fixture in `runtime/skills/community-script-fixture/SKILL.md`
- [X] T008 Add native scriptable skill metadata fixture in `runtime/skills/community-script-fixture/skill.yaml`

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Establish shared protocol models, policy, parser infrastructure, script runner boundary, and fact helpers used by every user story.

**CRITICAL**: No user story work should begin until this phase is complete.

- [X] T009 [P] Add `SkillSource` model in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/SkillSource.java`
- [X] T010 [P] Add `SkillPackage` model in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/SkillPackage.java`
- [X] T011 [P] Add `SkillAction` model in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/SkillAction.java`
- [X] T012 [P] Add `RuntimePolicy` model in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/RuntimePolicy.java`
- [X] T013 [P] Add `ArtifactReference` model in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/ArtifactReference.java`
- [X] T014 [P] Add `ScriptActionResult` model in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/ScriptActionResult.java`
- [X] T015 [P] Add `CompatibilityReport` model in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/CompatibilityReport.java`
- [X] T016 [P] Add `SkillFactProjection` model in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/SkillFactProjection.java`
- [X] T017 Extend `SkillRuntimeOptions` with source policy, allowed runtime, timeout cap, compatibility and context-read settings in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/SkillRuntimeOptions.java`
- [X] T018 Extend `SkillDefinition` with sourceId, owner, instructionSummary, contentRef, actions, references, assets, enabled and compatibilityStatus in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/SkillDefinition.java`
- [X] T019 Add `SkillActionValidator` for schema, runtime, timeout and path policy checks in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/SkillActionValidator.java`
- [X] T020 Add `SkillFactFactory` for skill lifecycle and action facts in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/SkillFactFactory.java`
- [X] T021 Add `SkillResultFactory` for success, partial success, failure, timeout and blocked results in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/SkillResultFactory.java`
- [X] T022 Add Python script runner tool module for declared skill actions in `ai-agent-station-study-tools-python/app/tools/skill_script_runner.py`
- [X] T023 Register `skill_script_runner` in Python tool registry in `ai-agent-station-study-tools-python/app/runtime/registry.py`
- [X] T024 Wire new skill runtime options defaults in `ai-agent-station-study-app/src/main/resources/application-test.yml`

**Checkpoint**: Protocol models, policy validation, fact helpers, and Python script runner boundary are ready.

---

## Phase 3: User Story 1 - 注册并使用正式 Skill 能力单元 (Priority: P1) MVP

**Goal**: A well-formed skill package can be loaded, validated, discovered, inspected, executed as a capability unit, and returned with structured result semantics.

**Independent Test**: Use `workspace-readme-summarizer` or `community-script-fixture` to refresh registry, list skill definitions, inspect one skill without full content, execute it, and verify structured result fields.

### Tests for User Story 1

- [X] T025 [P] [US1] Add parser contract tests for required metadata and action summary in `ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/SkillPackageParserTest.java`
- [X] T026 [P] [US1] Add registry validation tests for duplicate, missing metadata and disabled skills in `ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/SkillRegistryValidationTest.java`
- [X] T027 [P] [US1] Add `skill_tool` discovery and inspection tests in `ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/SkillToolDiscoveryTest.java`
- [X] T028 [P] [US1] Add `skill_execute_tool` structured result tests in `ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/SkillExecuteToolResultTest.java`

### Implementation for User Story 1

- [X] T029 [US1] Update YAML parsing to support `actions`, owner and nested schemas in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/SkillYamlParser.java`
- [X] T030 [US1] Update Markdown parsing to produce bounded instruction summaries in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/SkillMarkdownParser.java`
- [X] T031 [US1] Normalize native skill package metadata into expanded `SkillDefinition` in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/DefaultSkillParser.java`
- [X] T032 [US1] Add skill package validation and enabled-state filtering in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/DefaultSkillRegistry.java`
- [X] T033 [US1] Extend registry interface with package source, action summary and validation accessors in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/SkillRegistry.java`
- [X] T034 [US1] Update `skill_tool` list output to include scenario, version, constraints, actions and compatibility status in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/agent/tool/impl/SkillTool.java`
- [X] T035 [US1] Update `skill_tool` detail output to support selective content, actions and references in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/agent/tool/impl/SkillTool.java`
- [X] T036 [US1] Update `skill_execute_tool` request parsing for `action_name` and `execution_mode` in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/agent/tool/impl/SkillExecuteTool.java`
- [X] T037 [US1] Update `SkillExecutor` to create `SkillExecution` state, selected action metadata and normalized `SkillResult` in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/SkillExecutor.java`
- [X] T038 [US1] Update `workspace-readme-summarizer` fixture to include action metadata in `runtime/skills/workspace-readme-summarizer/skill.yaml`
- [X] T039 [US1] Document MVP validation commands in `docs/skill-runtime-upgrade/us1-validation.md`

**Checkpoint**: US1 is independently usable as the MVP: a formal skill capability can be registered, inspected and executed with structured output.

---

## Phase 4: User Story 2 - 运行脚本化 Skill (Priority: P1)

**Goal**: A skill can declare and execute a governed script action, with parameter validation, path boundary checks, timeout handling, normalized results, artifact refs and recovery guidance.

**Independent Test**: Execute a local fixture script action that generates markdown output, then verify success, invalid arguments, missing dependency and timeout cases.

### Tests for User Story 2

- [X] T040 [P] [US2] Add script action validation tests in `ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/SkillActionValidatorTest.java`
- [X] T041 [P] [US2] Add Java script action adapter tests in `ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/ScriptActionExecutionTest.java`
- [X] T042 [P] [US2] Add Python script runner happy path and failure tests in `ai-agent-station-study-tools-python/app/tests/test_skill_script_runner.py`
- [X] T043 [P] [US2] Add script action artifact mapping tests in `ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/ScriptActionArtifactTest.java`

### Implementation for User Story 2

- [X] T044 [US2] Add `SkillScriptActionRequest` DTO in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/SkillScriptActionRequest.java`
- [X] T045 [US2] Add `SkillScriptRunnerClient` for calling Python script runner tool in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/SkillScriptRunnerClient.java`
- [X] T046 [US2] Add `SkillScriptActionExecutor` to validate and execute declared script actions in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/SkillScriptActionExecutor.java`
- [X] T047 [US2] Add script action support to `SkillExecutor` selection and result aggregation in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/SkillExecutor.java`
- [X] T048 [US2] Implement bounded stdout, stderr, structured output and artifact handling in `ai-agent-station-study-tools-python/app/tools/skill_script_runner.py`
- [X] T049 [US2] Add fixture script that generates structured output and markdown artifact in `runtime/skills/community-script-fixture/scripts/summarize.py`
- [X] T050 [US2] Add fixture script that simulates dependency missing behavior in `runtime/skills/community-script-fixture/scripts/dependency_gap.py`
- [X] T051 [US2] Add fixture script that simulates timeout behavior in `runtime/skills/community-script-fixture/scripts/timeout.py`
- [X] T052 [US2] Update tool configuration to expose script runner service defaults in `ai-agent-station-study-app/src/main/resources/application-test.yml`

**Checkpoint**: US2 is independently testable: declared script actions run through governed execution and return typed success/failure results.

---

## Phase 5: User Story 3 - 对接社区 Skill 生态 (Priority: P2)

**Goal**: Community-style skill packages can be scanned, classified, checked, normalized when safe, or rejected with actionable compatibility reports.

**Independent Test**: Run compatibility checks across 10 local fixture packages and verify every package gets `compatible`, `adaptable` or `rejected` with reasons.

### Tests for User Story 3

- [ ] T053 [P] [US3] Add compatibility service tests for compatible, adaptable and rejected packages in `ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/SkillCompatibilityServiceTest.java`
- [ ] T054 [P] [US3] Add scripts.yaml normalization tests in `ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/ScriptsYamlCompatibilityTest.java`
- [ ] T055 [P] [US3] Add community fixture matrix test for 10 packages in `ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/CommunitySkillFixtureMatrixTest.java`
- [ ] T056 [P] [US3] Add rejected package path traversal test in `ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/CommunitySkillSecurityTest.java`

### Implementation for User Story 3

- [ ] T057 [US3] Add `SkillCompatibilityService` to produce compatibility reports in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/SkillCompatibilityService.java`
- [ ] T058 [US3] Add `ScriptsYamlParser` for community script declarations in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/ScriptsYamlParser.java`
- [ ] T059 [US3] Add compatibility report fact generation in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/SkillFactFactory.java`
- [ ] T060 [US3] Update `DefaultSkillParser` to merge native actions and scripts.yaml actions in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/DefaultSkillParser.java`
- [ ] T061 [US3] Update `DefaultSkillRegistry` to keep rejected and adaptable load summaries for operators in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/DefaultSkillRegistry.java`
- [ ] T062 [P] [US3] Add compatible fixture package in `runtime/skills/community-fixtures/compatible-skill/SKILL.md`
- [ ] T063 [P] [US3] Add adaptable fixture package in `runtime/skills/community-fixtures/adaptable-skill/scripts.yaml`
- [ ] T064 [P] [US3] Add rejected path traversal fixture in `runtime/skills/community-fixtures/rejected-path-escape/scripts.yaml`

**Checkpoint**: US3 is independently testable through local community fixture compatibility reports.

---

## Phase 6: User Story 4 - Skill 在 Agent 中完整发挥作用 (Priority: P2)

**Goal**: Agent planning, execution, recovery and summary flows treat skills as high-level capabilities while keeping tool-level traceability.

**Independent Test**: Run a ReAct task that clearly matches a skill, verify the agent selects the skill, receives skill-level observations, and can recover from failed skill execution.

### Tests for User Story 4

- [ ] T065 [P] [US4] Add ReAct skill candidate injection tests in `ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/ReactSkillInjectionTest.java`
- [ ] T066 [P] [US4] Add agent skill selection integration test in `ai-agent-station-study-app/src/test/java/com/flocier/test/spring/ai/ReactSkillSelectionIntegrationTest.java`
- [ ] T067 [P] [US4] Add skill failure recovery integration test in `ai-agent-station-study-app/src/test/java/com/flocier/test/spring/ai/ReactSkillRecoveryIntegrationTest.java`
- [ ] T068 [P] [US4] Add workflow skill injection disabled/enabled tests in `ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/WorkflowSkillInjectionTest.java`

### Implementation for User Story 4

- [ ] T069 [US4] Update tool collection factory to include richer skill descriptions in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/agent/tool/DefaultToolCollectionFactory.java`
- [ ] T070 [US4] Update `DefaultSkillRegistry.buildSkillDescription` to include scenario, constraints and action summaries in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/DefaultSkillRegistry.java`
- [ ] T071 [US4] Update ReAct prompt rendering to expose skills as high-level capabilities without full content injection in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/agent/react/prompt/ReactPromptTemplateRenderer.java`
- [ ] T072 [US4] Update `SkillExecutor` failure paths to produce recovery-friendly `llmObservation` in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/skill/SkillExecutor.java`
- [ ] T073 [US4] Update `ToolRunner` result mapping to preserve skill result metadata in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/agent/tool/DefaultToolRunner.java`
- [ ] T074 [US4] Update summary agent inputs to prefer skill-level final result with trace details in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/agent/summary/SummaryAgent.java`
- [ ] T075 [US4] Add workflow skill injection switch handling in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/service/execute/flow/step/Step4ExecuteStepsNode.java`
- [ ] T076 [US4] Document agent skill selection examples in `docs/skill-runtime-upgrade/agent-selection.md`

**Checkpoint**: US4 is independently testable through ReAct skill selection, skill-level result summaries and recovery observations.

---

## Phase 7: User Story 5 - 运营治理与可追踪沉淀 (Priority: P3)

**Goal**: Every skill load, validation, execution, action, artifact and compatibility outcome is observable, auditable, replayable and consumable by memory extraction.

**Independent Test**: Execute success, failure, timeout and artifact-producing skill tasks, then verify facts, artifacts, memory source attribution and replay metadata.

### Tests for User Story 5

- [ ] T077 [P] [US5] Add skill fact projection tests in `ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/SkillFactProjectionTest.java`
- [ ] T078 [P] [US5] Add skill ledger persistence integration test in `ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/SkillLedgerIntegrationTest.java`
- [ ] T079 [P] [US5] Add skill memory source attribution test in `ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/SkillMemoryExtractionTest.java`
- [ ] T080 [P] [US5] Add skill replay projection test in `ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/SkillReplayProjectionTest.java`

### Implementation for User Story 5

- [ ] T081 [US5] Add skill fact projection fields to tool result attributes in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/agent/tool/ToolExecutionResult.java`
- [ ] T082 [US5] Update `ToolResultPayload` mapping to preserve skill ledger facts and artifact roles in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/agent/tool/ToolResultPayload.java`
- [ ] T083 [US5] Update agent execution recorder to persist skill facts from tool executions in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/ledger/impl/AgentExecutionRecorderImpl.java`
- [ ] T084 [US5] Update artifact memory model to include skill execution source metadata in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/model/entity/ArtifactMemoryItem.java`
- [ ] T085 [US5] Update memory build command to consume skill-originated facts in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/model/entity/LedgerMemoryBuildCommandEntity.java`
- [ ] T086 [US5] Add skill replay projector in `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/ledger/replay/projector/SkillExecutionProjector.java`
- [ ] T087 [US5] Add operator-facing skill load and execution summary DTO in `ai-agent-station-study-api/src/main/java/com/flocier/api/dto/SkillRuntimeSummaryResponseDTO.java`
- [ ] T088 [US5] Add operator summary query service in `ai-agent-station-study-case/src/main/java/com/flocier/application/agent/skill/SkillRuntimeSummaryApplicationService.java`

**Checkpoint**: US5 is independently testable through facts, ledger, memory source attribution and replay projection.

---

## Phase 8: Polish & Cross-Cutting Concerns

**Purpose**: Documentation, validation, regression coverage and consistency checks across all user stories.

- [ ] T089 [P] Update feature quickstart with final implementation commands in `specs/001-skill-runtime-upgrade/quickstart.md`
- [ ] T090 [P] Add OpenSpec implementation handoff notes in `docs/skill-runtime-upgrade/openspec-handoff.md`
- [ ] T091 [P] Add application dev skill runtime defaults for new options in `ai-agent-station-study-app/src/main/resources/application-dev.yml`
- [ ] T092 Add end-to-end fixture validation script documentation in `docs/skill-runtime-upgrade/e2e-fixtures.md`
- [ ] T093 Run Java regression suite and record result in `docs/skill-runtime-upgrade/verification.md`
- [ ] T094 Run Python tool service tests and record result in `docs/skill-runtime-upgrade/verification.md`
- [ ] T095 Run quickstart scenarios and record pass/fail gaps in `docs/skill-runtime-upgrade/verification.md`
- [ ] T096 Review generated contracts against implementation and update `specs/001-skill-runtime-upgrade/contracts/skill-tools.md`

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 1 Setup**: No dependencies.
- **Phase 2 Foundational**: Depends on Phase 1 and blocks all user story work.
- **Phase 3 US1**: Depends on Phase 2 and is the MVP.
- **Phase 4 US2**: Depends on Phase 2 and can begin in parallel with US1 after foundational work, but final script result aggregation depends on T037.
- **Phase 5 US3**: Depends on Phase 2 and can begin after compatibility models exist.
- **Phase 6 US4**: Depends on US1 for formal skill discovery and US2 for script action recovery paths.
- **Phase 7 US5**: Depends on US1 and US2 for normalized skill/action results.
- **Phase 8 Polish**: Depends on the stories selected for release.

### User Story Dependencies

- **US1 (P1)**: Required MVP; no dependency on other stories after foundational work.
- **US2 (P1)**: Independent script-action slice after foundational work; integrates with US1 result factory for complete MVP+script capability.
- **US3 (P2)**: Can be developed after foundational compatibility models; independent from agent selection.
- **US4 (P2)**: Requires US1 discovery/execution semantics; benefits from US2 recovery semantics.
- **US5 (P3)**: Requires normalized result/fact semantics from US1/US2.

### Within Each User Story

- Tests are listed before implementation and should fail before implementation.
- Models and contracts precede parser, service and runtime integration tasks.
- Runtime integration precedes agent or ledger integration tasks.
- Each story checkpoint must be validated before moving to the next priority when working sequentially.

---

## Parallel Opportunities

- T002-T008 can run in parallel after T001 because they create separate files.
- T009-T016 can run in parallel because they create separate model files.
- T025-T028 can run in parallel because they create separate US1 tests.
- T040-T043 can run in parallel because they create separate US2 tests.
- T053-T056 can run in parallel because they create separate US3 tests.
- T065-T068 can run in parallel because they create separate US4 tests.
- T077-T080 can run in parallel because they create separate US5 tests.
- Fixture package files T062-T064 can run in parallel after compatibility parser contract is understood.

## Parallel Example: User Story 1

```text
Task: "T025 Add parser contract tests for required metadata and action summary in ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/SkillPackageParserTest.java"
Task: "T026 Add registry validation tests for duplicate, missing metadata and disabled skills in ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/SkillRegistryValidationTest.java"
Task: "T027 Add skill_tool discovery and inspection tests in ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/SkillToolDiscoveryTest.java"
Task: "T028 Add skill_execute_tool structured result tests in ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/SkillExecuteToolResultTest.java"
```

## Parallel Example: User Story 2

```text
Task: "T040 Add script action validation tests in ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/SkillActionValidatorTest.java"
Task: "T041 Add Java script action adapter tests in ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/ScriptActionExecutionTest.java"
Task: "T042 Add Python script runner happy path and failure tests in ai-agent-station-study-tools-python/app/tests/test_skill_script_runner.py"
Task: "T043 Add script action artifact mapping tests in ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/ScriptActionArtifactTest.java"
```

## Parallel Example: User Story 3

```text
Task: "T053 Add compatibility service tests for compatible, adaptable and rejected packages in ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/SkillCompatibilityServiceTest.java"
Task: "T054 Add scripts.yaml normalization tests in ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/ScriptsYamlCompatibilityTest.java"
Task: "T055 Add community fixture matrix test for 10 packages in ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/CommunitySkillFixtureMatrixTest.java"
Task: "T056 Add rejected package path traversal test in ai-agent-station-study-app/src/test/java/com/flocier/test/domain/skill/CommunitySkillSecurityTest.java"
```

---

## Implementation Strategy

### MVP First

1. Complete Phase 1 setup.
2. Complete Phase 2 foundational protocol and script runner boundaries.
3. Complete Phase 3 US1.
4. Validate US1 independently using `skill_tool` and `skill_execute_tool`.
5. Stop and demo formal skill capability registration, discovery and execution.

### MVP Plus Script Actions

1. Complete MVP First.
2. Complete Phase 4 US2.
3. Validate governed script action success, invalid arguments, missing dependency and timeout behavior.

### Incremental Delivery

1. Deliver US1 as formal skill capability.
2. Deliver US2 as scriptable skill execution.
3. Deliver US3 as community compatibility.
4. Deliver US4 as agent-level skill selection and recovery.
5. Deliver US5 as governance, facts, memory and replay.

### Parallel Team Strategy

1. One engineer owns foundational models and parser work.
2. One engineer owns Python script runner and Java script action client.
3. One engineer owns compatibility fixtures and reports.
4. One engineer owns agent integration and ledger/memory/replay after US1/US2 stabilize.

---

## Notes

- All tasks use project-relative paths from repository root.
- `[P]` means the task is parallelizable within the dependency rules above.
- Story labels map to spec user stories: US1 formal capability, US2 scriptable skill, US3 community skill ecosystem, US4 full agent role, US5 governance and traceability.
- Keep skill-specific logic in package definitions or fixtures; do not hardcode fixture behavior in shared runtime.
- Skill execution must always return typed output, even on failure.
- Community packages must not become executable without compatibility approval.
