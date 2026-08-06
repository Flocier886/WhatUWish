# Ledger / Memory / Artifact 升级交接说明

本文档用于下一版 Codex 窗口快速理解本轮版本优化目标、设计约定和用户重点要求。

## 工具结果内容边界更新（2026-08-04）

`normalize-tool-result-content-boundaries` 已完成。它是对既有 ledger / artifact 基础的收口，不新增
Rich Tool 的 Progress、Replay 或前端协议。

- 新写入的 `tool_invocation_ledger` 请求与响应均使用 `schemaVersion=2`。响应只保留状态、错误、耗时、
  `llmObservation`、唯一的受控 `result`、`artifactRefs` 和 allowlisted `attributes`；不再并列写入
  `outputText`、`outputData`、`structuredOutput`、`rawPayload` 或 `ledgerFacts`。
- `ext_json` **保留**，因为 Runtime Event 仍需要 `agentId`，skill 仍需要其独立追踪字段。新写入仅允许
  `agentId`、`skillName`、`skillExecutionId`、`skillResultSummary`、`usedTools`，以及 Rich Tool 预创建调用
  的 `lifecycle=rich_tool`；其中不再镜像 arguments、结果、observation 或 artifact 引用。历史 v1 行保持
  只读兼容，不迁移、不双写。
- `outputText` 仅是当前运行时的遗留文本回退，ReAct 优先消费 `llmObservation`，v2 payload 不持久化
  `outputText`。同一步的多个工具调用分别生成带 `toolCallId` 的 TOOL message，聚合 observation 也保留
  `[toolCallId] toolName:` 前缀，不会互相覆盖。
- `web_fetch` 将经安全校验、提取和长度控制后的网页正文保存为真实 artifact。模型只得到标题、URL、长度、
  截断事实、artifact 标识和下一步 `artifact_read` 提示。artifact 保存失败即明确失败，不能把未登记的正文
  冒充已交付产物。
- `artifact_read` 只接受 `artifactId` 或 `storageKey`，按受限 `offset` / `limit` 返回当前预览；结构结果只有
  定位元数据、`hasMore` 和 `nextOffset`，正文不进入 canonical result。一次读取仍可能给当前 TOOL message
  注入受限预览，但没有实现跨所有工具调用的全局 context compaction。
- DeepSearch 仅收紧终态 summary / observation 与通用 v2 投影；完整报告、evidence 正文和 Python SSE 阶段
  事件不会进入 Tool Invocation。本次不启动 DeepSearch Stage 3。

已通过受控验收：`DefaultToolRunner -> tool_invocation_ledger -> artifact_ledger` 路径模拟了 `web_fetch` 和
`artifact_read`。验证网页正文与 artifact 正文预览不会进入 v2 payload 的 `result`，同时模型仍取得 artifact
引用与下一步读取动作。

## 下一版本目标

下一版本要对 Agent Runtime 的 `ledger`、`memory`、`artifact` 体系做正式化升级。目标不是继续做 demo 级调用记录保存，而是参考隔壁 `D:\JavaStudy\ai-agent-master` 的完整设计，把 agent 运行过程中的 LLM 调用、tool 调用、step 流程、observation、artifact 产物、memory 记忆和上下文构建机制梳理成正式运行时基础设施。

这次优化完成后，这一部分应当能支撑：

- agent 运行过程追踪。
- agent step 级调试。
- LLM/tool 调用回放。
- artifact 产物保存、引用和后续读取。
- memory 长短期记忆沉淀与检索。
- 上下文构建和 observation 供给。
- 后续前端流式输出和交互展示。

再下一个版本计划开发前端流式输出内容和前端页面交互。因此本版本需要提前考虑运行时事件模型，但不必急着实现完整前端 SSE/WebSocket 交互。

## 核心职责边界

后续设计必须守住以下边界：

- `ledger` 是历史事实记录：记录运行期间实际发生过什么。
- `artifact` 是运行中产生的可复用对象：保存文件、报告、脚本输出、工具产物等可引用内容。
- `memory` 是跨轮次可检索经验/知识：保存用户偏好、项目长期信息、任务级记忆和可检索片段。
- `observation/context` 是 LLM 当前能看见并据此决策的信息：它可以来自 ledger、artifact、memory、tool result，但不能等同于这些存储本身。

不要把这四类概念混成一个“大记录表”。数据库保存完整，不代表 LLM 运行时能正确决策；运行时 observation/context 必须专门设计。

## Ledger 设计要求

Ledger 要从简单日志升级为正式运行记录体系。需要客观分析当前项目已有的 `llmLedger`、`toolLedger`、artifact 保存逻辑是否职责冲突，不能因为已有代码存在就默认沿用。

重点需要明确：

- LLM ledger 应该记录 prompt/messages、model、参数、token、响应、错误、耗时、step 归属等 LLM 调用事实。
- Tool ledger 应该记录 tool name、输入参数、执行状态、结构化结果、llmObservation、错误、耗时、step 归属等工具调用事实。
- Agent run / step ledger 应该记录一次 agent 运行的整体状态、每一步思考/动作/观察/停止原因、失败原因和最终答案。
- Ledger 记录的是发生事实，不要把 artifact 的大内容或 memory 的长期知识直接塞进 ledger 主模型。
- Ledger 要支持后续回放与调试：能回答 LLM 当时看到了什么、为什么调用这个工具、工具返回了什么、哪一步生成了哪个产物。

## Artifact 设计要求

Artifact 要向隔壁 master 的真实产物定义靠齐。它不是 LLM 调用记录，也不是 tool ledger 的别名。

当前已收紧 artifact ledger 语义：普通 LLM 响应摘要保留在 `llm_invocation_ledger`，普通 Tool observation / summary / `structuredOutput` 保留在 `tool_invocation_ledger`。只有 Python artifacts、skill runner `generatedArtifacts`、用户上传、文件写出、脚本输出文件等可复用、可寻址、可追踪对象才进入 `artifact_ledger`。历史 `artifactType=llm_response`、`artifactType=tool_result`、`storageType=inline_summary` 视为 legacy pseudo artifact，后续 memory/replay/artifact 查询默认不要把它们当作真实产物。

Artifact 应该表示运行过程中产生的可复用结果，例如：

- 文本报告。
- 文件。
- 表格。
- 图片。
- 脚本输出。
- 工具生成的中间结果。
- 可被后续工具或 LLM 引用的结构化产物。

### Artifact 运行时链路现状

当前 artifact 运行时链路采用“工具声明、Java 统一落账”的边界：

- Python 工具通过响应体 `artifacts` 返回文件产物元信息，例如 `artifact_save`、`file_write` 和普通 Python 工具显式生成的文件。
- skill script runner 会把脚本新增或修改的文件暂存到本地 artifact 目录，并在 `structured.generatedArtifacts` 与 `artifacts` 中返回可落账字段。
- Java 侧由 `ArtifactRuntimeCollector` 从 `artifacts`、`generatedArtifacts`、map 型 `artifactRefs` 中提取真实产物；它不会从普通 `llmObservation`、普通 `outputText` 或普通 `structuredOutput` 自动猜产物。
- `DefaultToolRunner` 先记录 `tool_invocation_ledger`，拿到 `toolInvocationId` 后再由 `ArtifactRuntimeLedgerRecorder` 统一写入 `artifact_ledger`。
- artifact 写入复用 `LedgerRecordingService.recordArtifact(...)` 的准入规则，并且 fail-open：写入失败只记录日志，不中断工具调用主流程。
- 当前仍使用本地文件路径或暂存目录作为 `storageRef`；对象存储、下载链接和预览链接后续另起任务补齐。

这条链路的关键约束是：Python 工具不直接访问 ledger，artifact ledger 只保存可寻址对象索引与摘要，不保存完整大文件内容。

Artifact 至少应考虑以下元信息：

- `artifactId`
- `name`
- `type`
- `mimeType`
- `storageRef` 或本地/远程存储引用
- `sourceRunId`
- `sourceStepId`
- `sourceToolName`
- `createdAt`
- `summary`
- `size`
- `metadata`

运行时不要把完整 artifact 大内容盲目塞给 LLM。应提供适合模型决策的摘要、路径、引用方式和必要预览。完整 artifact 由工具或专门读取能力按需读取。

## Memory 设计要求

Memory 不要只做简单文本保存。要设计清楚不同记忆的生命周期和进入上下文的方式。

建议至少区分：

- 短期运行上下文：当前 run 或当前 thread 内可用。
- 用户偏好记忆：跨会话保留，影响回答风格和默认选择。
- 项目长期记忆：记录项目约定、架构判断、重要历史决策。
- 任务级记忆：某个 feature/change/thread 范围内的上下文。
- 可检索知识片段：可通过关键词或向量召回。

Memory 的关键不是“存进去”，而是“什么时候、以什么摘要、按什么优先级进入 LLM 上下文”。需要考虑 `MemoryRetriever`、`ContextAssembler` 或类似组件。

## Observation / Context 设计要求

这是本项目已经踩过坑的重点。

此前 skill/runtime 优化中确认：ReAct 决策主要依赖 `llmObservation` / TOOL message / `lastObservation`。如果工具把有效数据只放在 `structuredOutput`，而 observation 只是“读取成功”“搜索完成”，LLM 会拿不到信息，出现重复调用工具、无法停止、`max_step_reached` 等问题。

后续所有工具和运行时记录都必须遵守：

- 工具 observation 必须包含模型下一步决策需要的关键信息。
- observation 要有信息密度，但不能无脑塞完整大文本。
- `structuredOutput` 用于程序消费，`llmObservation` 用于 LLM 消费，两者职责不同。
- artifact/memory/ledger 可以作为 context 来源，但进入 LLM 前必须整理成清晰、简洁、有引用路径的上下文。
- 不要通过全局拼接所有 structuredOutput 的方式偷懒修复 observation，这会污染上下文并放大 token 成本。

## 与 Skill 版本的关系

当前 skill 板块已经完成 master-style 升级：

- 默认使用 master-style skill 工具链。
- Python 侧 `skill_script_runner` 已作为正式运行工具接入。
- skill 脚本在临时工作区运行，不直接污染原始 skill 包目录。
- 脚本产物目前先保存到本地路径，并返回 artifact 引用信息。
- 完整 artifact 运行时处理尚未接入 ledger/artifact 正式体系，下一版需要接上。

下一版不要再大改 skill 主架构，除非 ledger/artifact 对接确实需要小范围调整。重点应放在运行时记录、产物、记忆和上下文构建。

## 参考项目要求

参考项目路径：

```text
D:\JavaStudy\ai-agent-master
```

参考时要重点看职责和流程：

- master 如何记录 LLM 调用。
- master 如何记录 tool 调用。
- master 如何处理 observation。
- master 如何保存和引用 artifact。
- master 是否把 artifact 信息提供给 LLM，以及提供的是完整内容、摘要还是 fileInfo/reference。
- master 的 memory 如何进入上下文。
- master 的运行时事件或 step 结构如何支撑前端展示。

不能只看类名照搬。若本项目已有结构不同，需要说明差异后做轻量融合。

## 代码质量要求

用户明确强调：不要一味做加法。

执行下一版时请遵守：

- 先审核现状，再设计改动。
- 发现 demo 级重复代码或职责混乱时，可以做清洗和删除。
- 新增对象必须有清楚责任，不要为了“看起来完整”建立空壳层。
- 优先沿用项目已有 DDD 分层和本地风格。
- Java 侧和 Python 工具侧都要同等重视。
- Python 工具不是测试工具，是 agent 能力和体验的一部分。
- 新增关键代码、工具和复杂流程要有中文注释或中文说明，帮助后续审核。
- speckit/OpenSpec 生成文档默认使用中文。

## 建议的下一版 speckit 输入

可在新窗口中使用以下描述作为 `/speckit.specify` 的起点：

```text
下一版本任务是对 Agent Runtime 的 ledger、memory、artifact 体系做正式化升级。目标不是做 demo 级别的调用记录保存，而是参考隔壁 ai-agent-master 的完整设计，把 agent 运行过程中的 LLM 调用、tool 调用、step 流程、observation、artifact 产物、memory 记忆和上下文构建机制梳理成正式运行时基础设施。

这次升级需要重点明确各对象职责边界：ledger 负责记录运行过程，artifact 负责保存可复用产物，memory 负责长期/短期可检索记忆，context/observation 负责把有效信息提供给 LLM 做下一步决策。优化后的设计需要支持后续 agent 运行回放、调试、前端流式事件展示和页面交互展示。

实现上要参考隔壁 master 项目的 ledger/memory/artifact 设计，但不能机械照搬，需要结合当前项目已有架构进行轻量、高质量的融合。不要一味做加法，如果当前已有 demo 级代码职责不合理，可以做清洗、合并、删除和重构。工具层、Python 工具返回、artifact 运行时处理、LLM observation 都要作为正式能力考虑，不能只做测试级实现。
```

## 建议验证方向

下一版完成后，至少应能验证：

- ReAct 单次运行能完整记录 run、step、LLM call、tool call。
- LLM 可见 observation 与数据库 ledger 记录一致但不混同。
- 工具产出的 artifact 能保存、索引、摘要、回读。
- artifact 引用能进入后续 LLM/tool 调用，避免只保存不用。
- memory 能被写入、检索，并以合理摘要进入上下文。
- 异常工具调用、LLM 失败、max step、人工停止等情况能被 ledger 正确记录。
- 后续前端可以基于运行时事件展示 agent 过程，而不是反查散乱日志。
