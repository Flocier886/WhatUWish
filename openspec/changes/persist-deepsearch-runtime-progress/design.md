## Context

`deep_search_tool` 已完成 Python Rich Research Agent 与 Java 专属调用的首轮对接。Python 在一次研究执行中已经能够产生带有 `schemaVersion`、`eventId`、`executionId`、`sequence`、`phase`、`status`、`occurredAt`、受限 `summary` 与受控 `data` 的 SSE 领域事件，并在 artifact 发布成功后发出 `artifact_created` 事实。

当前 Java 只消费 DeepSearch 的终态结果并写入通用 `tool_invocation_ledger`。中间进度、artifact 创建时点、断流与失败事实没有逐条持久化，也没有“持久化提交后才对外发布”的保证。若把这些信息继续放入 `tool_invocation_ledger` 的请求/响应 JSON，或在专属表终态写入一个 `stages_json`，会分别造成通用调用账本职责混杂，或造成覆盖写入、并发恢复、去重和有序回放困难。

本设计服务于下一阶段的运行事实基础，而不是提前建设 DeepSearch 专属前端或 Replay。前端仍只能消费后端拥有的 Runtime Event / Replay DTO，不能读取数据库或 artifact storage；ReAct 只消费终态的受控 observation，不能消费研究过程和长文本。

## Goals / Non-Goals

**Goals:**

- 为 Rich Tool 建立最小、通用、追加式的运行事实持久化基础：有序、幂等、可关联 artifact，并保证提交后才发布 Runtime SSE。
- 为 DeepSearch 建立一对一的专属执行记录，表达其查询、研究模式、当前/终态状态、报告 artifact、消费进度和受控错误信息。
- 建立 Java 专属 Python SSE 消费链路，将受信任的 Python 领域事件映射为 Java 运行事实，而不让 Python 知道 Java ledger、observation 或前端 DTO。
- 保持 `tool_invocation_ledger` 仅作为通用工具调用总账，终态 observation 继续可支持 ReAct 下一步决策。
- 所有新数据库表、字段、索引及外键在 DDL 中使用清晰的中文 `COMMENT` 说明职责与语义。
- 为之后的持久化恢复、专属 Replay 投影与前端实时展示保留真实且可查询的事实来源。

**Non-Goals:**

- 不修改 Python DeepSearch 的研究算法、Prompt、选源规则、artifact 物理存储语义或 Python 内部完整 LLM ledger。
- 不修改既有 `tool_invocation_ledger` 字段，也不将 DeepSearch 阶段、网页全文、完整报告、完整证据、完整 prompt、原始模型响应或原始 HTTP body 写入该表。
- 不实现 DeepSearch 专属 Replay DTO/projector、前端页面、前端状态模型、artifact 预览/下载 API 或通用前端 SSE 协议扩张。
- 不创建预先包容所有 Rich Tool 领域字段的万能业务表，不把动态阶段真相保存在 `stages_json` 一类覆盖式 JSON 字段中。
- 不改造同一 ReAct step 的多工具并发执行语义，也不将中间 progress 注入 LLM 上下文。

## Decisions

### 1. 采用“通用事实账本 + DeepSearch 专属执行投影”双层持久化

新增 `runtime_event_ledger` 作为跨 Rich Tool 可复用的基础设施表。它只表达所有 Rich Tool 都可能具有的最小运行事实：归属（run/session/request/tool invocation）、稳定序号、上游事件身份、事件类型、阶段、状态、发生/记录时间、受控摘要、受控展示补充、artifact 引用和受控错误。

新增 `deep_search_execution`，与一个 `tool_invocation_ledger` 一对一关联。它表达 DeepSearch 独有的执行语义：查询、研究模式、执行状态、终态摘要、报告 artifact、最后消费序号/事件、错误、版本和生命周期时间。

原因：前者是可用于其他 Rich Tool 的通用运行时能力，后者承载 DeepSearch 的领域模型。二者分别避免了“每个工具重复建设事件基础设施”和“用万能 JSON 吞掉所有工具领域结构”。

考虑过的替代方案：

- 只用 `tool_invocation_ledger`：拒绝。请求/响应 JSON 是调用输入和终态结果的载体，不是增量运行事实账本；混入阶段、前端数据和长内容会破坏职责边界。
- 只建 DeepSearch 专属表并使用 `stages_json`：拒绝。每次更新 JSON 无法自然表达追加事实、严格顺序、幂等、失败点和增量恢复；终态一次性写入则无法保证实时落库。
- 为每个事件阶段各建一张表：拒绝。阶段是不断演进的过程事实，不值得用大量结构相近的表提前固化。

### 2. `runtime_event_ledger` 是追加式权威事实，`deep_search_execution` 是可更新的当前/终态投影

每个合格的上游 Python 事件在同一数据库事务内：插入一条运行事实，并同步更新 DeepSearch 执行记录的当前状态、`last_sequence`、`last_event_id`、生命周期时间和终态投影字段。事件表不更新、不删除；专属执行表允许更新。

`runtime_event_ledger` 至少以 `(tool_invocation_id, sequence)` 和 `(tool_invocation_id, upstream_event_id)` 建立唯一性约束。`sequence` 用于有序读取与缺口检测，`upstream_event_id` 用于重连/重试的幂等去重。若上游事件序号倒退、冲突或出现不可接受缺口，Java 必须将其作为受控协议失败处理，不能伪造连续事实。

原因：追加账本提供可验证事实和恢复基础；执行投影把当前状态查询保持简单。未来如需 `stage_snapshot_json` 等加速读模型，只能从账本重建，不能反过来作为权威来源。

考虑过的替代方案：仅保存最后状态。拒绝，因为断流、重连、重复投递和历史回放都无法说明发生过什么。

### 3. Python SSE 仅经 Java DeepSearch 专属适配层消费和归一化

Java 的 `DeepSearchTool` / 专属 SSE Client 负责消费 Python SSE。专属 mapper 首先验证事件版本、必填关联标识、正整数序号、允许的 phase/status、时间格式、长度与受控数据白名单；随后生成内部运行事实命令。通用 `PythonToolAdapter`、`DefaultToolRunner`、`DefaultToolReplayProjector` 不承载 DeepSearch 的阶段分支。

Python 的 `data` 只可映射为版本化、限长的展示补充，例如候选数、已选数、已抓取数、已验证数或 artifact 描述符必要元数据。网页全文、完整 evidence/report、完整 prompt、模型原始输出、token、密钥、本地绝对路径、原始 HTTP body 不得跨过该适配边界。

原因：Python 保持研究领域协议所有权，Java 保持 ledger、artifact、observation、Runtime SSE 所有权；专属映射也是未来专属展示契约的唯一合理入口。

考虑过的替代方案：让 Python 直接生成 Java `llmObservation` 或前端 presentation。拒绝，因为会把跨服务协议耦合到 Java 运行时和 UI 细节，且会弱化 Java 的安全边界。

### 4. 以“artifact 登记、事实持久化、提交、发布”保证可恢复性

对于普通进度事件，流程为：接收并校验 Python SSE -> 在事务中插入运行事实与更新 DeepSearch 执行投影 -> 提交 -> 发布 Java Runtime SSE。

对于包含 artifact 描述符的事件，流程为：接收并校验 -> 在同一事务边界中通过既有 artifact 登记能力确保 artifact 可被关联 -> 插入带 `artifact_id` 的运行事实与更新执行投影 -> 提交 -> 发布 Java Runtime SSE。实现时复用现有 `artifact_ledger` 的幂等登记与关联约定，避免重复建立 DeepSearch artifact 账本。

持久化事务失败时不得发布成功的 Runtime SSE；发布失败不回滚已经提交的事实。重复的 `upstream_event_id` 不重复写入也不重复发布；正常重连从已提交的最后事件继续处理。

原因：前端断线、SSE 发布失败和服务恢复都不能抹去已经发生的真实执行事实。

### 5. DeepSearch 只在终态生成一次受控 observation

中间阶段事件和 artifact 创建进度不写入当前 ReAct 的 TOOL message / `lastObservation`。成功、部分成功或可推进终态时，Java 根据终态结果、专属执行投影和已登记 artifact 构造一次简洁 observation：研究结论摘要、已验证来源/证据的受控统计、限制，以及通过 `artifact_read` 阅读指定 artifact 的明确指引。失败时输出有限、可行动的失败原因。

完整报告和证据正文仅保留在 artifact storage，由 `artifact_read` 按限长与 offset 读取。`tool_invocation_ledger.llm_observation` 只保存这个最终受控 observation；其 `response_payload_json` 继续保存既有单一 v2 终态 payload，而非运行过程容器。

原因：单次 ReAct 可能调用多个工具，每个工具调用必须有独立 observation；运行过程不应覆盖其他工具结果或污染上下文窗口。

### 6. 数据模型和状态语义先小后稳

初始 `deep_search_execution` 仅固化已有稳定语义：`query`、`research_mode`、`status`、`final_summary`、`report_artifact_id`、`error_code`、`error_message`、`last_sequence`、`last_event_id`、`schema_version`、生命周期时间和并发控制版本。候选数、证据数、覆盖率、各内部阶段详细状态保持在追加事件的受控 payload 中，待出现明确查询或展示需求后再提升为列。

状态映射必须区分执行终态与证据质量：`completed`、`terminal_completed`、`terminal_partial` 等可推进终态不等同于所有问题均有充分证据；认证、配置、配额、外部服务不可用及输入前提变化等不可推进情形使用受控失败。

原因：避免数据库在未形成稳定产品契约前被过度建模，同时保留清楚的扩展路径。

## Risks / Trade-offs

- [Python 事件协议演进导致 Java 无法解析] -> 以 `schemaVersion`、显式允许的事件枚举和专属 mapper 校验控制；未知或不兼容版本终止为受控协议失败，不把原始载荷透传给 observation/SSE。
- [SSE 断流后收到重复或乱序事件] -> 使用上游 `eventId` 和 `sequence` 的双唯一约束，结合最后消费位置做幂等与顺序校验；重复不重发，冲突/倒退记录受控失败。
- [artifact 描述符与实际 artifact 账本不一致] -> 复用现有 artifact 登记、hash/大小/MIME 校验和关联能力；未能登记时整个事件事务失败且不发布成功事件。
- [事件 payload 逐渐膨胀并泄露内容] -> mapper 只抽取字段白名单，做长度上限和敏感字段拒绝；完整内容继续由 artifact storage 和 `artifact_read` 管理。
- [数据库增长] -> 事件为关键阶段事实而非逐 token 日志，建立按 tool invocation / run 的索引；归档与长期存储策略留给后续独立变更。
- [落库成功但 Runtime SSE 发布失败] -> 不回滚已提交事实；后续连接应由持久化读取/replay 能力恢复，而非依赖内存补发。
- [现有事务与 emitter 边界不清] -> 实现前审计 `LedgerRecordingService`、artifact collector、`ResponseBodyEmitter`、执行结果实体和 replay/read 入口，并用事务后回调或等价机制确保发布发生在提交后。

## Migration Plan

1. 审计现有 Java DeepSearch 调用、ledger/artifact 写入、运行输出发布和数据库迁移机制，确定已有实体与事务边界。
2. 新增数据库迁移：创建 `runtime_event_ledger` 与 `deep_search_execution`、中文 `COMMENT`、外键、唯一约束和查询索引；不修改已有 `tool_invocation_ledger`。
3. 增加 domain/application/infrastructure 模型与 repository，并提供事件追加和执行投影更新的事务服务。
4. 将 DeepSearch SSE 处理切换到专属 consumer/mapper，按事务提交后发布 Runtime SSE 的顺序接入；删除被替代的 DeepSearch 同步包装/注册/配置，避免双正式入口。
5. 以单元、集成和真实 ReAct DeepSearch 运行验证成功、部分成功、artifact、重复事件、乱序事件、持久化失败与发布失败边界。
6. 部署时先执行迁移再发布应用；旧历史运行不回填专属执行和事件事实，读取方必须能优雅处理“本阶段之前没有该数据”。

回滚策略：应用回滚时保留新增表及已记录事实，不删除数据；旧版本忽略新表即可继续运行。若迁移部署失败，在应用发布前修复迁移，不对既有工具总账做不可逆变更。

## Open Questions

- 当前 Java `ResponseBodyEmitter` 是否已有能携带版本化 Runtime Event 的提交后发布入口，还是需要本变更增加受控的内部发布命令；实施审计后确定，不在本设计中预设前端协议细节。
- Python SSE 的 artifact 描述符是否已具备 Java `artifact_ledger` 登记所需的稳定字段（artifactId、类型、媒体类型、大小、hash、storage ref、摘要）；若缺少，优先在双方已有领域协议中补齐最小字段，并单独记录兼容策略。
- 事件序号缺口的恢复语义取决于 Python 流是否支持从某个 `eventId` / sequence 续传；本阶段必须先保证已收到事件的事实正确持久化，续传机制只在现有协议支持时接入。
