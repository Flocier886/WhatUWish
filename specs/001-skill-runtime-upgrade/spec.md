# Feature Specification: Skill Runtime Upgrade

**Feature Branch**: `260713-flocier-skill-module-maturation`

**Created**: 2026-07-14

**Status**: Draft

**Input**: User description: "这次的任务是要把skill部分搭建成一个正式的能力单元，而不是一味的搭建基础架构。换句话说就是将skill部分进行大升级，让其支持脚本化、支持与社区的各个skill对接，支持skill在agent中的真正完整作用。然后参考设计可以看隔壁ai-agent-master项目的skill设计与开发。"

## User Scenarios & Testing *(mandatory)*

### User Story 1 - 注册并使用正式 Skill 能力单元 (Priority: P1)

作为能力维护者，我希望一个 skill 不再只是目录、说明或提示词片段，而是可以被注册、发现、校验、执行、沉淀结果的正式能力单元，这样团队可以把复杂任务沉淀为可复用能力。

**Why this priority**: 这是本次升级的核心价值。如果 skill 不能成为正式能力单元，后续脚本化、社区接入和 agent 调用都会继续停留在基础设施层。

**Independent Test**: 准备一个包含说明、元数据、输入输出约定、引用资料和可执行动作的示例 skill，注册后验证 agent 能发现该 skill、读取其能力说明、按约定执行，并返回结构化结果。

**Acceptance Scenarios**:

1. **Given** 系统存在一个符合约定的 skill 包，**When** 能力维护者刷新或加载 skill，**Then** 系统展示该 skill 的名称、用途、输入、输出、约束、可用动作和版本信息。
2. **Given** agent 收到一个适合该 skill 的用户任务，**When** agent 选择并执行 skill，**Then** 用户得到明确的最终回答，系统同时保留执行摘要、结构化输出、使用过的下游能力和产物引用。
3. **Given** skill 定义缺少必需信息或存在重名，**When** 系统加载 skill，**Then** 该 skill 不会进入可用列表，并向维护者给出可定位的校验原因。

---

### User Story 2 - 运行脚本化 Skill (Priority: P1)

作为 agent 使用者，我希望 skill 可以声明并运行受控脚本动作，使 agent 能完成搜索、分析、生成、转换、索引构建等复杂任务，而不需要把所有步骤硬塞进对话提示或手工工具调用里。

**Why this priority**: 用户明确要求支持脚本化。没有脚本化能力，skill 仍然只能依赖通用工具拼装，无法承载社区中常见的真实 skill 工作流。

**Independent Test**: 准备一个带脚本动作的 skill，让 agent 使用该 skill 完成一次资料检索或文件生成任务，验证脚本动作被正确选择、参数被校验、执行边界被限制、结果和产物被回传。

**Acceptance Scenarios**:

1. **Given** 一个 skill 声明了可用脚本动作、参数、用途和执行限制，**When** agent 执行该动作，**Then** 系统只允许执行已声明动作，并按动作定义返回状态、输出摘要、错误信息和产物引用。
2. **Given** 用户提供的脚本参数缺失或类型不符合约定，**When** agent 请求执行脚本动作，**Then** 系统拒绝执行并返回可恢复的参数问题说明。
3. **Given** 脚本动作超时、失败或没有生成预期结果，**When** 执行结束，**Then** 用户和 agent 都能看到失败原因、可恢复建议、已产生的部分结果和可追踪执行标识。

---

### User Story 3 - 对接社区 Skill 生态 (Priority: P2)

作为能力集成者，我希望系统能接入社区常见 skill 包，使团队可以复用外部已有技能、迁移隔壁项目中的 skill 设计，并按本项目治理要求完成兼容校验。

**Why this priority**: 社区对接直接决定 skill 系统是否能从内部样例走向真实生态。它应排在核心执行之后，但必须在本次升级内成为一等目标。

**Independent Test**: 选取不少于 10 个代表性社区 skill 包，覆盖说明型、资料型、脚本型、带引用资料型、带产物型等类别，验证它们能被识别、导入、兼容报告和受控执行。

**Acceptance Scenarios**:

1. **Given** 一个社区 skill 包采用常见的说明文档、元数据、脚本、引用资料和资产组织方式，**When** 集成者导入该 skill，**Then** 系统生成兼容性报告，并说明可直接使用、需要适配或不允许使用的原因。
2. **Given** 社区 skill 包包含本项目不支持或未授权的动作，**When** 系统加载该 skill，**Then** 不会静默放行风险动作，并给出明确的治理结果。
3. **Given** 社区 skill 包通过兼容校验，**When** agent 处理匹配任务，**Then** agent 可以像使用内部 skill 一样发现、选择、执行并沉淀结果。

---

### User Story 4 - Skill 在 Agent 中完整发挥作用 (Priority: P2)

作为 agent 编排使用者，我希望 skill 能参与 agent 的能力选择、执行过程、错误恢复、结果汇总和后续记忆提取，而不是只作为普通工具列表中的一个薄包装。

**Why this priority**: 用户强调 skill 要在 agent 中发挥真正完整作用。该能力保证 skill 融入主链路，而不是旁路脚本平台。

**Independent Test**: 使用同一任务分别触发普通工具执行和 skill 执行，验证 agent 能基于任务语义选择合适 skill，skill 执行过程能被主链路观测，最终结果能被 ledger、memory 和 replay 消费。

**Acceptance Scenarios**:

1. **Given** 用户任务与某个 skill 的适用场景匹配，**When** agent 规划下一步行动，**Then** skill 会以能力单元身份进入候选能力，并带有用途、约束和预期输出摘要。
2. **Given** skill 执行过程中使用了多个下游动作，**When** 执行完成，**Then** agent 汇总的是 skill 级结果，同时保留下游动作明细用于追踪。
3. **Given** skill 返回失败或低置信结果，**When** agent 继续推理，**Then** agent 可以基于恢复建议选择修正参数、换用其他能力、请求用户补充或结束任务。

---

### User Story 5 - 运营治理与可追踪沉淀 (Priority: P3)

作为系统运营者，我希望每次 skill 的加载、校验、执行、失败、产物生成和事实沉淀都可观察、可审计、可回放，这样 skill 扩展不会破坏现有 ledger、memory 和 replay 主体系。

**Why this priority**: 这是长期演进质量门槛。它不一定最先交付给终端用户，但必须成为正式能力单元的一部分。

**Independent Test**: 执行一组成功、失败、超时、产生产物、无产物的 skill 任务，验证每次执行都有一致的事实记录、执行摘要、产物关系和可回放事件。

**Acceptance Scenarios**:

1. **Given** 任意一次 skill 执行，**When** 执行结束，**Then** 系统记录 skill 标识、版本、输入摘要、执行状态、使用动作、输出摘要、产物引用和失败原因。
2. **Given** skill 产生了可复用结论或产物，**When** memory 提取流程运行，**Then** memory 能识别其来源是 skill 执行结果，并保留来源链路。
3. **Given** 运营者排查一次异常 skill 执行，**When** 查看执行轨迹，**Then** 可以定位到具体 skill、动作、参数摘要、执行状态和可恢复建议。

### Edge Cases

- 社区 skill 包缺少必需说明、元数据或输入输出约定时，系统应拒绝注册或标记为不可执行。
- 不同来源的 skill 使用相同名称、相同动作名或冲突版本时，系统应给出冲突报告，并避免 agent 使用不确定能力。
- skill 声明的脚本动作试图访问未授权位置、执行未声明动作或绕过运行边界时，系统应阻止执行并记录治理事实。
- skill 说明文档很长、引用资料很多或资产体积较大时，agent 只应接收必要摘要，避免上下文污染。
- skill 执行过程中下游动作部分成功、部分失败时，系统应保留部分结果、失败明细和最终可恢复状态。
- skill 执行生成多个产物时，最终结果应能区分主产物、辅助产物和临时中间产物。
- 社区 skill 依赖本地没有的运行环境、凭证或数据时，系统应报告缺口，而不是让 agent 反复尝试失败。
- skill 版本升级后，历史 ledger、memory 和 replay 仍应能识别当时使用的是哪个版本。
- skill 与普通工具都可完成同一任务时，agent 应能基于任务复杂度、可复用性和输出要求选择更合适的能力。

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST treat each skill as a registered capability unit with identity, title, description, scenario, version, inputs, outputs, constraints, actions, references and ownership metadata.
- **FR-002**: System MUST support loading skills from one or more configured skill sources, including internal sources and community-imported sources.
- **FR-003**: System MUST validate each skill before making it available to agents, covering required metadata, unique identity, readable instructions, declared inputs, declared outputs and allowed actions.
- **FR-004**: System MUST provide a discoverability view that lets agents and operators list available skills with concise descriptions, scenarios, constraints, tags and action summaries.
- **FR-005**: System MUST let an agent inspect a selected skill's detailed instructions and execution contract without injecting the full package content by default.
- **FR-006**: System MUST support scriptable skill actions that are explicitly declared by the skill and selected by name or task intent.
- **FR-007**: System MUST reject attempts to execute undeclared skill actions, unknown skills, disabled skills or invalid action parameters.
- **FR-008**: System MUST support action-level execution policies, including timeout, allowed runtime category, allowed input shape, output expectations and artifact behavior.
- **FR-009**: System MUST normalize script action results into a common skill result shape containing success state, final answer, structured output, output summary, generated artifacts, used actions, recovery guidance and error details.
- **FR-010**: System MUST support community skill package compatibility checks and report whether a package is usable as-is, usable after adaptation, or rejected.
- **FR-011**: System MUST preserve community skill documentation, references and assets in a way that agents can consume selectively by relevance instead of loading everything into prompt context.
- **FR-012**: System MUST support imported skills that include references, assets, prompt templates, executable actions and optional generated outputs.
- **FR-013**: System MUST let agents use skills as high-level capabilities during task planning and execution, not only as raw file or script access.
- **FR-014**: System MUST allow skill execution to use a scoped set of permitted downstream capabilities while preventing recursive or uncontrolled self-invocation.
- **FR-015**: System MUST expose skill execution observations that are concise, recovery-friendly and traceable to structured result fields.
- **FR-016**: System MUST record every skill execution as a first-class execution fact with skill identity, version, execution id, parent task context, input summary, action summary, status and result summary.
- **FR-017**: System MUST associate generated artifacts with the skill execution that produced them and distinguish final artifacts from intermediate artifacts.
- **FR-018**: System MUST make skill-originated results eligible for memory extraction through the same governed fact flow used by other agent results.
- **FR-019**: System MUST support replay and debugging by preserving enough structured facts to reconstruct what skill ran, why it was selected, what actions it used and what it returned.
- **FR-020**: System MUST provide failure handling for validation failures, missing dependencies, denied actions, timeouts, script failures, empty outputs and incompatible community packages.
- **FR-021**: System MUST provide configurable enablement at skill source, skill, action and agent-entry level so operators can roll out capability safely.
- **FR-022**: System MUST prevent skill packages from silently expanding their permissions beyond declared and approved boundaries.
- **FR-023**: System MUST support at least one internal example skill and at least one imported community-style scriptable skill as acceptance fixtures.
- **FR-024**: System MUST provide operator-facing summaries for loaded skills, rejected skills, incompatible packages and recent skill executions.
- **FR-025**: System MUST keep existing atomic tool and agent behavior usable when skill runtime is disabled or when no matching skill exists.

### Key Entities

- **Skill Package**: A reusable capability bundle supplied by the project or community. It contains human/agent instructions, structured metadata, optional references, optional assets and optional executable actions.
- **Skill Definition**: The normalized, validated capability description the system exposes to agents and operators after loading a skill package.
- **Skill Source**: A configured origin from which skill packages are loaded, such as an internal directory, imported community collection or curated local bundle.
- **Skill Action**: A declared executable operation within a skill, including its purpose, parameters, execution policy and expected outputs.
- **Skill Execution**: A single run of a skill for a task, with identity, selected action, scoped context, status, outputs, used downstream capabilities and trace facts.
- **Skill Result**: The normalized final output of a skill execution, including final answer, structured output, summary, artifacts, errors and recovery guidance.
- **Artifact Reference**: A durable pointer from skill execution to generated files or reusable outputs, with role information such as final, supporting or intermediate.
- **Compatibility Report**: The outcome of checking a community skill package against this project's skill requirements and governance rules.
- **Runtime Policy**: The approved execution boundaries for a skill or action, including allowed runtime category, timeout, access boundaries and enablement.
- **Skill Fact Projection**: The structured facts emitted by skill execution for ledger, memory, replay and debugging.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A maintainer can register and validate a new well-formed skill package in under 5 minutes, including seeing whether it is available to agents.
- **SC-002**: At least 10 representative community-style skill packages can be checked, with 100% receiving a clear compatible, adaptable or rejected outcome and actionable reasons.
- **SC-003**: At least 3 scriptable skills covering search, analysis and artifact generation complete their primary happy-path tasks with no manual intervention after invocation.
- **SC-004**: 100% of skill executions produce a normalized skill result with status, summary, structured output field, used action list and error or success state.
- **SC-005**: 100% of skill executions produce traceable facts containing skill identity, version, execution id, selected action, status and result summary.
- **SC-006**: In evaluation tasks where a skill is clearly more appropriate than raw atomic tools, the agent selects the relevant skill in at least 80% of runs.
- **SC-007**: For failed skill executions caused by invalid parameters, missing dependencies or denied actions, the agent receives recovery guidance in 100% of cases.
- **SC-008**: Long skill packages can be discovered without loading full package content into the agent's immediate context, while still allowing targeted reading of relevant instructions or references.
- **SC-009**: Disabling skill runtime leaves existing non-skill agent tasks functioning with no user-visible regression in the covered acceptance tests.
- **SC-010**: Operators can inspect the latest skill load and execution outcomes within one troubleshooting view or report, including failures and rejected packages.

## Assumptions

- The previous skill foundation work already provides a baseline for skill directory discovery, parsing, registration, path guarding, basic skill reading and basic skill execution entry.
- This feature upgrades that foundation into a complete capability system rather than replacing the entire agent runtime.
- Community skill compatibility means supporting common package concepts such as instructions, metadata, references, assets and declared executable actions; it does not mean accepting every external package without adaptation.
- Script execution is governed and allowlisted. Arbitrary unregistered scripts, implicit permissions and silent dependency installation are out of scope.
- Skill results should flow through the existing fact, artifact, memory and replay concepts instead of allowing skills to privately write memory or bypass observability.
- The adjacent `ai-agent-master` project is used as a reference for target capability behavior and package shape, not as a requirement to copy implementation details line by line.
- A management UI is not required for the first delivery of this feature, but operator-readable summaries and reports are required.
- Network-dependent community skills may require offline compatibility checks or explicit dependency reporting when credentials, services or external access are unavailable.
