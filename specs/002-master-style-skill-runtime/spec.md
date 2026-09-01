# Feature Specification: Master 风格 Skill Runtime

**Feature Branch**: `002-master-style-skill-runtime`

**Created**: 2026-07-15

**Status**: Draft

**Input**: User description: "目前计划将 skill 设计方式调整为隔壁 ai-agent-master 那样的 skill 包、说明书、受限工具、注册脚本运行方式，而不是默认在使用 skill 时进入独立子空间执行。当前项目需要先开发出自己的 master 风格版本；现有子空间执行架构暂时不作为本轮主路线，等整体效果稳定后再作为产品优化迭代考虑。"

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Agent 按需发现和使用 Skill 包 (Priority: P1)

作为使用自动 agent 的用户，我希望 agent 能先看到可用 skill 的摘要，再按任务需要读取某个 skill 的完整说明、检索 skill 包内资料，并调用该 skill 声明的脚本，从而让 skill 像一组可理解、可探索、可执行的能力包一样参与任务，而不是一开始就被转入黑盒式子空间执行。

**Why this priority**: 这是本次架构调整的核心价值。只有 agent 能直接理解和操作 skill 包，社区 skill 的说明书、参考资料和脚本才会真正进入 agent 工作流。

**Independent Test**: 准备至少一个包含 `SKILL.md`、参考资料和脚本声明的 skill 包，让 agent 完成“列出可用 skill、读取指定 skill、查找包内资料、执行注册脚本、基于结果回答用户”的完整流程，即可独立验证本故事。

**Acceptance Scenarios**:

1. **Given** 系统中存在多个已启用 skill 包，**When** agent 需要选择能力，**Then** agent 能看到每个 skill 的名称、描述和可用能力摘要，而不会一次性注入所有完整说明书。
2. **Given** 用户任务匹配某个 skill，**When** agent 请求读取该 skill，**Then** 系统返回该 skill 的完整 `SKILL.md`、包路径提示、可用脚本摘要和必要的使用提示。
3. **Given** skill 包内包含 `references/` 或类似参考资料，**When** agent 需要进一步理解资料，**Then** agent 能通过受限的读取、列目录和搜索能力检查包内内容。
4. **Given** skill 声明了可运行脚本，**When** agent 请求执行脚本，**Then** 系统只允许执行该 skill 已注册的脚本，并返回可供 agent 继续推理的执行摘要、输出和产物引用。

---

### User Story 2 - 社区 Skill 包可轻量接入 (Priority: P1)

作为 skill 包维护者，我希望只要按照社区常见结构提供 `SKILL.md`、可选脚本声明、可选参考资料和资源文件，就能让项目识别并暴露给 agent 使用，而不需要为每个 skill 编写大量项目专属能力对象。

**Why this priority**: 本次调整的关键目标之一是降低社区 skill 对接门槛。接入越轻，后续复用 master 项目和社区生态的成本越低。

**Independent Test**: 放入一个仿社区结构的 skill 包，包内只包含 `SKILL.md` 和可选 `scripts/`、`scripts.yaml`、`references/`，不新增专属 Java 业务类，验证系统能发现、展示、读取和执行注册脚本。

**Acceptance Scenarios**:

1. **Given** 一个 skill 包包含合法的 `SKILL.md`，**When** 系统刷新 skill 列表，**Then** 该 skill 被识别为可用能力并出现在 agent 可见摘要中。
2. **Given** 一个 skill 包包含 `scripts/` 或 `scripts.yaml`，**When** 系统解析该 skill，**Then** 脚本被归入该 skill 的可执行脚本清单，且每个脚本具备名称、描述、运行类型和路径约束信息。
3. **Given** 一个 skill 包缺少必要说明或脚本声明非法，**When** 系统刷新 skill 列表，**Then** 系统能给出可诊断的失败原因，并避免把不可用 skill 暴露给 agent。

---

### User Story 3 - 默认执行路径不再进入 Skill 子空间 (Priority: P2)

作为架构维护者，我希望 skill 的默认 agent 交互路径是“读取说明、检索资料、运行注册脚本”，而不是默认创建新的 skill 子空间执行链路，从而降低复杂度、提升可观察性，并让模型更自然地使用 skill。

**Why this priority**: 现有子空间执行思路仍有价值，但它更适合作为后续高级编排优化。本轮需要先获得更稳、更接近社区生态的基础路线。

**Independent Test**: 通过一次 agent skill 调用链路验证主流程只经过 agent-facing skill 工具和普通工具结果返回，不默认触发嵌套 agent 或独立子空间执行流程。

**Acceptance Scenarios**:

1. **Given** agent 选择使用某个 skill，**When** agent 读取说明、搜索资料或执行注册脚本，**Then** 这些操作作为主 agent 工具调用出现，而不是被隐藏在独立 skill 子空间中。
2. **Given** 系统仍保留旧的高阶执行入口，**When** 普通 skill 任务不需要该入口，**Then** agent 的默认提示和工具说明不会引导模型优先调用黑盒式执行能力。
3. **Given** 后续需要恢复或增强子空间执行，**When** 架构评审该能力，**Then** 它被视为兼容或高级优化路径，而不是本轮 master 风格 skill runtime 的必要前提。

---

### User Story 4 - 运行结果保持可追踪和可审计 (Priority: P3)

作为系统运营者，我希望 skill 工具调用、脚本执行、产物生成和失败原因仍能被记录和追踪，即使默认交互变轻，也不会丢失项目已有的结构化事实、产物引用和排障能力。

**Why this priority**: 轻量 agent 交互不能牺牲项目已有的治理价值。记录和审计是稳定产品化的基础，但不应反过来压重 agent 使用方式。

**Independent Test**: 执行一个会产生输出或文件的 skill 脚本，验证用户能看到结果，系统也能查到对应的调用记录、执行状态、失败信息和产物引用。

**Acceptance Scenarios**:

1. **Given** agent 执行一个注册脚本，**When** 脚本完成，**Then** 用户可获得清晰结果，系统可记录脚本名称、参数摘要、状态、输出摘要和产物引用。
2. **Given** 脚本执行失败或超时，**When** 结果返回给 agent，**Then** agent 能看到可恢复的失败说明，运营者能看到足够排障的结构化信息。
3. **Given** skill 工具读取或搜索包内资料，**When** 操作完成，**Then** 系统能区分该结果来自哪个 skill 包和哪次工具调用。

### Edge Cases

- skill 包名称重复时，系统必须避免歧义暴露，并给出明确冲突诊断。
- `SKILL.md` 缺少名称或描述时，系统必须将该包视为不可用或待修复，而不是让 agent 使用不完整 skill。
- agent 请求读取 skill 包之外的路径时，系统必须拒绝，并返回安全、可理解的错误信息。
- agent 请求执行未注册脚本、任意路径脚本或禁用脚本时，系统必须拒绝。
- 脚本执行超时、失败、无输出或生成过多产物时，系统必须返回可恢复说明，并保持主 agent 链路稳定。
- skill 包内参考资料很大时，系统必须支持按需读取和搜索，避免一次性注入过多上下文。
- 社区 skill 包同时存在自动脚本目录和显式脚本声明时，系统必须形成可预测的脚本清单，并避免重复或冲突。

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: 系统 MUST 能从配置的 skill 根目录发现多个 skill 包，并把每个合法 skill 包注册为 agent 可选择的能力。
- **FR-002**: 系统 MUST 将 `SKILL.md` 作为 skill 的主说明书，支持从中获取 skill 名称、描述和完整使用说明。
- **FR-003**: 系统 MUST 在 skill 摘要列表中只展示 agent 选择所需的简要信息，避免默认注入所有 skill 的完整说明和参考资料。
- **FR-004**: agent MUST 能按 skill 名称读取某个 skill 的完整说明、基础路径提示、可用脚本摘要和必要的使用信息。
- **FR-005**: 系统 MUST 提供只作用于 skill 包范围内的读取、列目录、文件匹配和内容搜索能力。
- **FR-006**: 所有 skill 包内文件访问 MUST 受到路径边界约束，禁止读取或搜索 skill 根目录之外的文件。
- **FR-007**: 系统 MUST 支持识别社区常见的 `scripts/` 和 `scripts.yaml` 脚本声明方式，并把它们归入该 skill 的注册脚本清单。
- **FR-008**: 系统 MUST 只允许 agent 执行已注册到对应 skill 的脚本，不允许 agent 通过任意路径直接执行脚本。
- **FR-009**: 脚本执行 MUST 支持结构化参数、命令行参数、超时控制、执行状态、标准输出、错误输出、结果摘要和产物引用。
- **FR-010**: 脚本执行产生的文件或产物 MUST 以可追踪引用返回，供 agent 回答用户或后续流程继续使用。
- **FR-011**: 默认 agent 使用 skill 的路径 MUST 是读取说明、检索资料和执行注册脚本，不得默认进入独立 skill 子空间执行链路。
- **FR-012**: 现有高阶 skill 执行入口 MAY 作为兼容或高级封装保留，但 MUST 不作为本轮 master 风格 skill runtime 的默认模型推荐路径。
- **FR-013**: 系统 MUST 为 skill 工具调用和脚本执行提供可诊断的失败信息，包括缺失 skill、非法路径、未知脚本、参数错误、执行失败和超时。
- **FR-014**: 系统 MUST 记录 skill 工具调用和脚本执行的来源、目标 skill、目标脚本、状态、输出摘要和产物引用，以满足后续追踪和审计。
- **FR-015**: 系统 MUST 允许 skill 包在不新增项目专属业务类的情况下完成发现、说明读取、资料检索和注册脚本执行。
- **FR-016**: 系统 MUST 保持 skill 包接入规则清晰可文档化，使开发者能根据模板创建新的社区风格 skill 包。

### Key Entities

- **Skill Package**: 一个可被系统发现和注册的能力包，包含主说明书、可选脚本、可选参考资料和可选资源文件。
- **Skill Manifest Content**: `SKILL.md` 中用于 agent 理解 skill 的名称、描述、适用场景、操作流程、脚本说明和注意事项。
- **Registered Script**: 属于某个 skill 的可执行脚本声明，包含脚本名称、描述、运行类型、相对路径、参数约定和启用状态。
- **Skill-Scoped Resource**: skill 包内可被读取、列举或搜索的文档、参考资料、资源文件或辅助文件。
- **Skill Tool Invocation**: agent 对 skill 发现、读取、检索或脚本执行能力的一次调用记录。
- **Script Execution Result**: 注册脚本执行后的结果，包括状态、摘要、输出、错误、超时信息和产物引用。
- **Artifact Reference**: 脚本生成或更新的可追踪产物引用，用于用户交付、后续读取和审计。

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 对于一个包含 `SKILL.md`、`scripts.yaml` 和参考资料的示例 skill 包，agent 能在一次端到端任务中完成发现、读取、搜索、脚本执行和结果回答，人工验收通过率达到 100%。
- **SC-002**: 新增一个社区风格 skill 包时，在不新增项目专属业务类的情况下，开发者能在 15 分钟内完成接入并让 agent 看到该 skill。
- **SC-003**: 在包含至少 10 个 skill 包的环境中，agent 初始可见的 skill 摘要仍保持可读，且不会默认加载所有 skill 的完整说明和参考资料。
- **SC-004**: 对非法路径、未知脚本、脚本失败和脚本超时四类异常场景，系统均能返回可恢复说明，且主 agent 会话不中断。
- **SC-005**: 至少 90% 的普通 skill 使用场景不需要调用旧的高阶子空间执行入口，即可完成读取说明、检索资料和脚本执行。
- **SC-006**: 每次脚本执行都能被追踪到目标 skill、目标脚本、执行状态、输出摘要和产物引用，审计信息完整率达到 100%。

## Assumptions

- 本轮以 master 风格 skill 包系统为主线，旧的子空间执行架构不删除，但默认不作为 agent 使用 skill 的首选路径。
- 本轮优先支持本地或已配置目录中的社区风格 skill 包；远程市场、在线安装和权限分发可作为后续能力。
- `SKILL.md` 是面向 agent 的主要说明材料，具体格式可兼容社区常见 front matter 和 Markdown 正文。
- `scripts/` 自动发现和 `scripts.yaml` 显式声明均属于本轮需要支持的常见社区接入方式。
- 脚本执行需要保持安全边界和可追踪结果，但具体隔离强度可在计划阶段结合现有运行时能力确定。
- 结构化事实、产物引用和审计记录作为后台治理能力保留，但不得让 agent-facing skill 使用体验变成黑盒子空间执行。
