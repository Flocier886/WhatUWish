# Feature Specification: DeepSearch Rich Tool

**Feature Branch**: `008-deepsearch-rich-tool`

**Created**: 2026-07-29

**Status**: Revised

**Input**: 将当前证据收集能力重铸为工具主导的 DeepSearch Rich Tool。它在一次工具调用内完成研究规划、多轮公开资料检索、证据累计、覆盖审查和带引用的研究结论；Java ReAct 只负责路由、调用、受控 observation 与产品呈现。本期不制作正式交付报告工具，不新增专属数据库表，也不实现 Python 内部完整 LLM Ledger。

## User Scenarios & Testing *(mandatory)*

### User Story 1 - 获得可直接阅读的深度研究结论 (Priority: P1)

用户提出需要多来源公开资料支撑的研究问题后，系统将完整研究工作交给 DeepSearch。工具自行发现研究缺口、进行必要的后续检索，并返回可直接阅读的研究结论、引用来源和明确限制，而不是只返回零散候选链接或要求通用 Agent 再完成研究。

**Why this priority**: 这是本版本的核心产品价值。研究任务的质量不应主要由通用 ReAct 的临场决策决定。

**Independent Test**: 使用受控的搜索、抓取和模型替身执行一个多维度研究问题，验证结果含最终结论、至少两条有来源的结论、覆盖审查结果以及可读取的研究产物。

**Acceptance Scenarios**:

1. **Given** 一个包含两个以上研究维度的公开调研问题，**When** 用户调用 DeepSearch，**Then** 工具输出带来源引用的研究结论，并说明每个未完全覆盖维度的限制。
2. **Given** 第一轮资料不足且仍有运行预算，**When** 工具识别到具体证据缺口，**Then** 它执行去重后的后续检索，并将新资料与前一轮资料共同用于最终结论。
3. **Given** 关键主张缺少可定位来源文本，**When** 工具生成研究结论，**Then** 该主张不得作为已证实结论交付。

---

### User Story 2 - 让通用 ReAct 路由而非代替研究 (Priority: P2)

当 Java 主 Agent 判定任务属于公开多来源调研时，它可以一次调用 DeepSearch 并得到足以停止继续搜索的受控 observation。主 Agent 不需要再自行规划多轮搜索或把候选摘要拼接成研究报告。

**Why this priority**: 这能将专业研究工作流收敛在工具内部，避免复杂任务受通用 ReAct prompt、短期上下文和单步预算限制。

**Independent Test**: 对 Java 工具结果适配进行测试，验证 DeepSearch 完成后 observation 包含结论、引用摘要、限制和 artifact 引用，且不含网页全文、完整 prompt 或模型原始响应。

**Acceptance Scenarios**:

1. **Given** DeepSearch 已成功完成，**When** Java 接收工具结果，**Then** 主 Agent 可从 observation 判断研究已完成、查看主要结论和限制，并能引用研究 artifact。
2. **Given** DeepSearch 因外部服务失败或预算耗尽而无法完成，**When** Java 接收工具结果，**Then** observation 明确说明可用资料、未完成原因和下一步建议，而不伪装为完整研究结论。
3. **Given** DeepSearch 已交付带限制的终态研究证据包，**When** Java 接收工具结果，**Then** 主 Agent 将该研究范围视为已终结，不得仅因工具内部规划或综合写作降级而再次调用相同范围的 DeepSearch。

---

### User Story 3 - 在回放中理解深度研究过程 (Priority: P3)

用户查看一次运行过程时，可以看到 DeepSearch 的研究计划、每轮查询、来源数量、覆盖审查和最终研究结论，不会把该工具当成普通文本工具或默认工具结果展示。

**Why this priority**: 深度研究是稳定且独立的产品能力，必须拥有专属、受控的 Rich Tool 展示投影，才能使用户相信并检查产出。

**Independent Test**: 使用结构化 DeepSearch 结果构造工具调用回放，验证专属投影生成研究阶段和最终结论条目，并且默认投影器不再处理该工具。

**Acceptance Scenarios**:

1. **Given** DeepSearch 返回多轮阶段结果，**When** 系统构建回放，**Then** 回放按研究迭代顺序展示查询、来源摘要、覆盖判断和最终结论。
2. **Given** DeepSearch 返回的内部状态包含网页正文、完整 prompt 或模型原始响应，**When** 系统构建展示投影，**Then** 这些内部内容不会进入回放数据。

### Edge Cases

- 搜索服务没有返回候选来源时，工具应交付“证据不足”的研究状态，而非虚构来源或结论。
- 抓取被安全策略、内容类型或网络错误阻止时，工具应保留失败原因并继续使用其余可验证资料。
- 后续查询与既有查询语义重复时，工具不得消耗新的搜索配额。
- 资料相互矛盾、来源时效明显不同或只覆盖部分问题时，工具应将矛盾和缺口列为限制，不得压缩为确定结论。
- 运行预算耗尽而研究仍不充分时，工具应输出部分研究结果和明确的停止原因。

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: 系统必须提供一个名称和描述均明确表达“深度研究”的独立工具能力；旧的仅证据收集语义不得继续作为其对外产品定位。
- **FR-002**: DeepSearch 必须在一次工具调用内完成研究规划、来源检索、来源筛选、证据提取、覆盖审查和最终研究结论生成。
- **FR-003**: 当覆盖审查发现明确缺口且仍有预算时，DeepSearch 必须基于已研究资料生成非重复的后续查询并执行下一轮研究。
- **FR-004**: DeepSearch 必须在单次运行内显式维护已尝试查询、来源、已验证证据、未解决缺口、冲突和剩余预算；该运行状态不得被误用为跨会话 memory 或数据库 ledger。
- **FR-005**: 工具必须只将有来源、可验证的证据用于事实性研究结论；未证实内容、冲突信息和证据不足必须以限制形式呈现。
- **FR-006**: 工具必须生成一个可复用的研究产物，其中至少包含研究任务、结论、引用、覆盖情况、限制和来源摘要。
- **FR-007**: 工具面向主 Agent 的 observation 必须提供研究是否完成、主要结论、关键来源、限制和 artifact 引用，且不得包含网页全文、完整 prompt、模型原始响应、密钥或内部请求载荷。
- **FR-008**: Java 侧必须将 `deep_search_tool` 作为既有 Python Tool Adapter 的正式工具配置接入，并保留受控 observation、最终 structured result、artifact 与 ledger facts；本期不得新增专属 Runtime Event、Replay projector、阶段流式事件或前端展示。
- **FR-009**: 工具失败、预算停止和证据不足时，必须返回结构化且可行动的失败或部分完成结果，不能只返回“成功/失败”。
- **FR-010**: 本期不得实现正式文档、网页报告或 PPT 的生成能力；该能力属于后续独立的报告交付 Rich Tool。
- **FR-011**: 本期不得新增 DeepSearch 专属数据库表，也不得将 Python 内部完整 LLM 调用内容写入 Java ledger；现有通用工具调用、artifact 与 ledger 基础设施继续作为边界。
- **FR-012**: 对于模型返回的空查询、重复查询、无效问题归属、策略缺失、问题覆盖不足或可恢复的结构化响应错误，DeepSearch 必须在 Python 工作流内执行有界恢复；恢复仍不能获得合格计划时，必须基于用户主题、问题、允许域和预算生成保守且覆盖所有问题的确定性检索计划，而不是把该内部失败交回 Java ReAct。
- **FR-013**: 最终研究写作必须拥有独立于一般研究节点的交付策略，包括更长但有上限的时限、有限重试、受控输入裁剪和不依赖模型的证据包降级交付。降级交付必须保留已验证证据、来源 URL、问题覆盖、引用和限制，且不得被表述为“工具尚未完成”。
- **FR-014**: DeepSearch 最终结果必须明确标识本次研究的终态处置语义：完整终结、带限制终结、调用方需要改变前提，或不可恢复的外部失败。内部模型修复、计划降级和写作降级不得被表示为调用方待处理的失败。
- **FR-015**: 每个最终结果必须包含由标准化研究范围计算出的非敏感范围标识。Java 必须在同一 Run 内识别已终结的相同研究范围，避免主 Agent 因重复 observation 再次发起没有新增研究目标的 DeepSearch；用户新增问题、范围或允许域时仍必须允许新调用。
- **FR-016**: Java 对面向 LLM 的 observation 必须按终态处置语义表达下一步：已终结的完整或部分研究引导主 Agent 消费结论和 artifact；仅确实需要调用方调整输入、权限、认证或外部前提时才请求重试、缩小范围或改用工具。
- **FR-017**: 本期最终结果和 artifact 元数据必须保留限长、无敏感信息的交付模式、阶段摘要和 artifact 摘要，作为后续实时展示与完整回放的稳定输入；本期不得把它们误实现为阶段 ledger、Replay projector 或前端流式展示。

### Key Entities *(include if feature involves data)*

- **DeepSearch 请求**: 用户研究主题、可选研究范围、交付语言与研究深度偏好。
- **DeepSearch 运行状态**: 仅在单次工具调用内存在的研究计划、迭代次数、查询历史、来源、已验证证据、缺口、冲突和预算。
- **研究证据**: 绑定研究问题、来源、可定位摘录、研究维度和限定条件的事实单元。
- **研究结论**: 基于已验证证据生成的用户可读研究回答，包含引用和限制。
- **研究 artifact**: 可被后续工具或用户引用的研究摘要、来源和结论产物，不等同于 ledger 记录或跨会话 memory。

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 在受控多维度研究场景中，100% 的完成结果包含最终研究结论、引用来源、覆盖状态和限制说明。
- **SC-002**: 在至少 3 个需要补充检索的受控场景中，工具均能在不重复既有查询的前提下执行后续研究，并将两轮资料纳入最终产物。
- **SC-003**: 在缺少可定位证据、来源冲突、搜索为空和预算耗尽的受控场景中，100% 的结果明确标示不确定性或停止原因，不虚构已验证结论。
- **SC-004**: Java 主 Agent 在收到成功的 DeepSearch observation 后，可无需再次调用搜索或抓取工具即可判断该研究任务已完成并引用其研究 artifact。
- **SC-005**: DeepSearch 的最终 result、observation、artifact 元数据与 ledger facts 均不泄露网页全文、完整 prompt、模型原始响应或密钥；阶段事件和专属回放展示属于后续独立版本。
- **SC-006**: 在空查询、重复查询、无效问题归属、策略缺失、覆盖缺失和可恢复结构化响应错误的受控场景中，100% 的运行进入搜索或返回明确的外部前提错误，不向 Java 返回内部规划失败。
- **SC-007**: 在最终综合写作首次超时、重试成功和全部写作尝试失败的受控场景中，100% 的有已验证证据运行均生成带 URL 与引用的正式研究证据包，且主 Agent observation 不包含“最终研究写作未完成”。
- **SC-008**: 在同一 Run 内，DeepSearch 已交付终态结果后对相同研究范围的重复调用被阻止或复用，且新增研究问题或允许域的调用仍可正常执行。

## Assumptions

- 当前 Python 搜索、网页安全抓取、artifact 保存和 OpenAI-compatible 模型配置可以继续作为 DeepSearch 的基础设施。
- 运行预算仍然是成本、安全和延迟的硬上限，但常规深度研究的默认策略应允许多轮补缺，而非固定为一次极小搜索。
- DeepSearch 的最终结论是研究型交付物；HTML、PPT、排版型正式报告和报告模板属于下一期 `report_delivery_tool`。
- Java 继续拥有工具调用事实、artifact 元数据收集和 Replay 协议；Python 不直接写入数据库或调用 Java ledger。
- Planner 与 Writer 的模型调用策略属于 Python Rich Tool 的内部交付责任，独立于 Java ReAct 的 step 预算；两者均采用有界恢复，不以无限循环换取质量。

## 第六阶段修订：模式化交付与推进语义（2026-07-31）

### 作为调用方，我只选择研究深度

对外 Rich API 仅接受 `topic`、`questions`、`language`、`preferredDomains` 和 `researchDepth`。`researchDepth` 是三个稳定的产品模式：

| 模式 | 最大研究轮次 | 最大搜索查询 | 每查询候选 | 最大正文抓取 | 调用语义 |
|---|---:|---:|---:|---:|---|
| `quick` | 1 | 3 | 5 | 3 | 快速的有界调研；工具必须合并问题保证每个问题都有检索入口。 |
| `standard` | 2 | 6 | 6 | 5 | 默认的多来源调研；只能对明确证据缺口补一轮。 |
| `deep` | 3 | 10 | 8 | 8 | 更充分的多轮调研；后续轮次只用于高价值、明确的覆盖缺口。 |

调用方不得传入 `queries` 或 `maxSearches` / `maxResultsPerSearch` / `maxFetches` / `maxIterations` 改写工具内部策略。服务端硬上限仍可收紧三个模式，但不因问题数量扩大模式预算。

### 工作流完成与证据质量分离

只要 Python 已在模式边界内完成研究工作流并成功交付了可引用 artifact，终态 `status` 为 `completed`、`deliveryDisposition` 为 `terminal_completed`。新增 `researchOutcome` 单独表达证据状态：

- `evidence_sufficient`：已核验证据足以支撑当前研究范围。
- `evidence_limited`：有可用的已核验证据，但仍有覆盖、冲突、轮次或外部依赖限制。
- `evidence_insufficient`：未获得可核验证据，但已交付包含具体限制的证据不足 artifact。

不放宽 URL、抓取安全、引用定位和证据映射校验。放宽的仅是“有限证据包是否算交付完成”的门槛；Java 必须消费这个 artifact 并继续回答或交给后续 report 工具，不得因为证据有限重调同范围 DeepSearch。

### 真正不可交付时的行动指引

仅当无法交付 artifact 时工具返回 `failed`。结果必须包含受控的 `callerAction`：`none`、`check_configuration`、`refresh_or_replace_credentials`、`wait_for_provider_quota`、`retry_later` 或 `use_other_capability`。搜索的单个 query/provider 失败只能记为限制并继续其余研究；只有所有路径都无法产生可交付结果时才能进入失败终态。
