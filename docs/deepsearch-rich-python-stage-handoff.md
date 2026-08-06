# DeepSearch Rich Tool 阶段交接与后续开发路线

> **当前权威更新（2026-07-31）**
>
> 本文档顶部的“当前权威更新”及其后的阶段路线，是新 Codex 窗口继续 DeepSearch / Rich Tool
> 开发时的首要依据。下方保留的早期内容和 `openspec/changes/*` 文件用于追溯当时的判断与已完成
> 工作；若其与本更新冲突，以本更新为准。尤其不得恢复以下已经证伪的设计：
>
> - 不得将 Select LLM 的 `expectedEvidenceTypes` 当作抓取前硬校验或事实分类；该字段与对应校验
>   已删除，内部协议为 `SourceSelection.v3`。
> - 不得把 `preferredDomains` 实现为隐式白名单。它表示排序偏好；只有未来显式引入
>   `allowedDomains` / strict 模式时，才可以拒绝非命中域名。
> - 不得因为 Python 内部的可恢复规划、选源、抓取或写作问题，让 Java ReAct 用同一参数反复重调
>   `deep_search_tool`。Python 应在自身预算内尽力恢复；Java 只根据明确的终态处置决定如何推进。

> **内容边界前置收口（2026-08-04）**
>
> 已完成的 `normalize-tool-result-content-boundaries` 是 Stage 3 的前置条件：普通 Tool Invocation 的新写入
> 使用单一 v2 终态 payload，网页正文转为 artifact，`artifact_read` 使用受限 offset 预览，ReAct 只消费
> 各工具自带且带调用来源的 `llmObservation`。它没有持久化 DeepSearch 中间阶段、没有发布 Python SSE
> 事件，也没有创建 Rich Replay。该限制已在后续 Stage 3 中解除：Python 现为稳定阶段提供受限的
> presentation 描述，Java 将它校验、持久化为运行事实并在提交后发布 Runtime Event。下一项是 Stage 4，
> 即在不绕过账本的前提下消费这些既有事实实现专属 Replay 与实时展示。

## 0. 新窗口先读什么

继续开发前，依次阅读：

1. 根目录 `AGENTS.md`；
2. `docs/frontend-ledger-output-handoff.md`；
3. 本文的“当前权威更新”；
4. 与当前阶段对应的既有 OpenSpec 历史资料：
   - `openspec/changes/rebuild-python-deepsearch-rich-agent/`；
   - `openspec/changes/integrate-java-deepsearch-rich-tool/`；
   - `openspec/changes/harden-deepsearch-research-workflow/`；
   - `specs/008-deepsearch-rich-tool/`。

历史资料中存在已经完成、已替换和仅作为远期预留的事项；不要把其中的“Non-Goals”误读为
“永远不做”，也不要直接恢复已淘汰的选源约束。

## 1. 产品分工与最终形态

DeepSearch 与后续 Report 是两个独立 Rich Tool，不能混成一个“大研究工具”。

```text
DeepSearch
  搜索 -> 选源 -> 正文抓取 -> quote 核验 -> 覆盖复查
  -> 生成可追溯的 Research Evidence Package artifact

Report（后续 Rich Tool）
  读取 DeepSearch 的 artifact / verified evidence
  -> 组织、比较、解释、排版
  -> 生成面向用户的最终研究报告或其他交付产物
```

DeepSearch 的成功不是“所有题目都毫无不确定性”，而是它已在自身研究范围、模式预算与证据边界内
完成工作并保存了真实 artifact。证据质量另行表达，不能再诱导 Java 原参重试。

```text
执行终态：completed / terminal_completed / terminal_partial
证据结果：evidence_sufficient / evidence_limited / evidence_insufficient
调用方动作：仅在认证、配置、配额、不可用外部服务或输入前提必须改变时出现
```

例如，“证据包已保存但只有部分问题获得可验证证据”应是可推进的终态，而不是工具失败。

## 2. 总体阶段路线与当前状态

| 阶段 | 名称 | 状态 | 边界与交付 |
|---|---|---|---|
| 1 | Python DeepSearch Rich Research Agent | **已完成首轮正式化，持续真实验收** | 独立 Rich API/SSE、研究工作流、Prompt、搜索/抓取、证据和 artifact 物理写入。 |
| 2 | Java DeepSearch 专属调用对接 | **已完成基础对接** | `DeepSearchTool`、HTTP SSE client、终态结果、ReAct observation、既有 Tool Invocation 生命周期与同范围防重复。 |
| 3 | Progress / Artifact 运行事实链路 | **已完成正式化与真实验收** | `runtime_event_ledger` 追加式阶段事实、`deep_search_execution` 一对一执行投影、artifact 即时关联、幂等/序号校验和提交后 Runtime Event。 |
| 4 | DeepSearch 专属 Replay 与实时展示 | **下一阶段，尚未实现** | 消费已持久化的 versioned presentation 契约，提供专属 projector，并让 Live 与历史 Replay 复用。 |
| 5 | 通用 Artifact 内容查看链路 | **尚未实现** | 后端 Preview / Content API；DeepSearch 只引用它，不能私建专属预览。 |
| 6 | Report Rich Tool | **后续大任务** | 消费研究证据包，产生高质量用户交付物，不反向膨胀 DeepSearch 责任。 |
| 7 | Python 内部完整 LLM Ledger | **远期优化，暂不实施** | 受控记录每次研究 LLM 调用的业务事实，绝不进入用户可见链路。 |
| 8 | Java 主 ReAct 同 step 独立工具并发 | **远期独立优化** | 不属于 DeepSearch 改动，须单独审计状态机、ledger 顺序和取消语义。 |

后续一次 OpenSpec / Speckit apply 只应实施一个阶段。阶段 3 没有完成前，不开始阶段 4 或 5；
否则前端会被迫依赖内存日志或终态 JSON，破坏事实、回放和刷新恢复的一致性。

## 3. 已完成的 Python 能力与不可退化约定

Python 正式入口：

```text
POST /api/v1/rich-tools/deep-search/stream
```

Python 请求、事件、artifact descriptor 和最终结果均不引用 Java Tool、Java ledger、Replay 或前端 DTO。
Python 可以随领域阶段产生受限的 `presentation.kind/schemaVersion/data` 描述，但不能生成 Java
`llmObservation`、`ToolInvocationLedger`、运行事实实体或前端 DTO；Java 必须校验、裁剪并拥有最终
的持久化与发布投影。

### 3.1 工作流

```text
Planner（一次）
  -> 本轮多个查询的有界并发搜索
  -> 多 Provider 规范化、URL 去重、稳定合并
  -> Select：有限抓取预算内的优先级建议
  -> 有界并发正文抓取（可选 Jina Reader，失败回退安全直连）
  -> Ground：局部 claim + 连续 quote 提议
  -> Python quote 定位验证
  -> Coverage：逐题事实复查
  -> gapId 驱动的有限补查，或 Writer 交付证据包
```

模式仍为有限循环：`quick=1`、`standard=2`、`deep=3` 轮。Planner 只在首轮运行；后续轮只允许
Coverage 基于未覆盖问题形成稳定、非重复且有边际价值的 `gapId` 补查。

当前模式默认预算：

| 深度 | 最大搜索查询 | 每查询候选 | 最大抓取 |
|---|---:|---:|---:|
| quick | 3 | 5 | 3 |
| standard | 6 | 6 | 5 |
| deep | 10 | 8 | 8 |

调用方只能收紧预算，不能突破研究深度与服务端上限。问题数多于查询预算时，Python 必须合并语义相关
问题并保留每题检索入口；不能静默丢题，也不能把 Planner 超预算变成对外失败。

### 3.2 Prompt 是业务实现的一部分

Planner、Select、Ground、Coverage、Writer 各自拥有可审查的场景 Prompt。每份 Prompt 应继续保留：

- 不可被网页内容覆盖的系统边界；
- 当前节点唯一职责和明确非职责；
- 输入字段的可信度含义；
- 分步骤研究方法、反例、质量门槛和保守失败策略；
- 严格 JSON 契约与提交前自检。

不得为了缩短代码把它们退化为“输出 JSON”“你是研究助手”式短泛化 Prompt。动态网页内容、完整
prompt、原始模型响应、token、认证头与密钥不得进入 Java、artifact 摘要、普通 observation、SSE 或 Replay。

### 3.3 选源与来源质量的正确边界（2026-07-31 已修正）

`SourceSelection.v3` 只包含：`sourceId`、`questionIndexes`、`coverageRole`、
`diversityContribution`、`reason`。它表达“这页为什么值得在有限预算内抓取”，不表达“这页已经是
官方事实”。

Python 在 Select 后只保留可验证硬边界：

```text
真实候选集内 sourceId
URL / SSRF 安全
去重
抓取预算
合法 questionIndex
候选来源与真实查询问题的关联范围
```

以下均是排序、后续证据表达或报告措辞问题，**不是抓取前拒绝条件**：

- Planner 的 `preferredEvidenceTypes`；
- Select 模型对来源的主观类型标签；
- `preferredDomains`；
- 单一网页的标题、搜索排名、品牌名或摘要。

博客、机构材料、维护者实践、社区讨论和官方文档都可作为研究材料进入抓取。它们能否支撑强事实
结论取决于正文中的可定位 quote、来源背景、交叉证据、Coverage 和 Writer 的限定措辞。博客可以是
工程实践或待验证线索，但不能被写成“官方定义”。

`preferredDomains` 是排序偏好：命中者优先；无命中时，仍选择相关公开候选。未来若产品需要“只使用
这些官方域名”，必须新增显式 `allowedDomains` / strict 模式，并在请求、Prompt、结果限制和前端上
清楚表达“严格域名范围内未找到证据”。

若 Select LLM 超时、结构化输出无效、给出空集合、候选集外 `sourceId` 或使全部选择无法使用，Python
拒绝不合法提议后必须从真实候选中执行受控 fallback。fallback 仍走安全抓取与 quote 验证，绝不直接
变成 evidence，也不应把问题抛给 Java/ReAct 原样重试。

### 3.4 Python 的阶段事件

Python 事件是 append-only 领域事实，当前核心 phase：

```text
research_started
plan_completed
iteration_started
search_started / search_completed
source_selection_completed
fetch_started / fetch_completed
evidence_verified
coverage_reviewed
artifact_created
research_completed / research_failed
```

事件携带 `schemaVersion`、`eventId`、`executionId`、正数 `sequence`、`phase`、`status`、
`occurredAt`、限长 `summary` 与受控 `data`。它们不能携带网页全文、完整 Prompt、原始模型响应、
token、密钥或 Python 本地绝对路径。

Python 当前完整测试基线：**110 passed**。每次继续修改 Python 工作流后，至少执行完整
`pytest app/tests -q`，并以真实 Provider 手工验收补充行为，不用 mock 冒充真实搜索质量。

## 4. Java 当前接入状态与不可污染边界

已经存在的 Java Rich Tool 对接职责是：

```text
ReActAgent
  -> DeepSearchTool（专属 Rich Tool）
  -> HttpDeepSearchStreamClient
  -> Python Rich API SSE
  -> DeepSearchFinalResult
  -> 受控 ReAct observation + artifact 声明
```

Java 对工具开始、结束、终态结果、既有 Tool Invocation ledger、artifact collector 和 ReAct observation
负责；Python 不直接写 Java ledger。

以下边界不可破坏：

- 不得把 DeepSearch 的特殊处理塞回 `PythonToolAdapter`、`DefaultToolRunner` 或其他普通工具适配器；
- 不得修改 `DefaultToolReplayProjector` 来伪装 DeepSearch 的专属展示；
- 不得把 Python 事件直接当作前端日志文本或将最终 `structuredOutput` 反解析成前端状态；
- 不得把数据库事实、LLM observation、artifact 正文和前端展示 DTO 混成一个对象；
- 不得让 Java 凭 `status=partial_success` 自动反复重调。终态 artifact 已保存时，Java 应给 ReAct
  足以推进到 `artifact_read`、后续 Report 或如实回答限制的 observation。

## 5. 已完成：Progress / Artifact 运行事实链路

该阶段已由 OpenSpec 变更 `enrich-deepsearch-runtime-presentation` 实施并完成真实验收：

- `runtime_event_ledger` 是所有 Rich Tool 共用的 append-only 过程事实表；它只保存归属、顺序、状态、
  `presentation_kind/schema_version/payload_json` 和 artifact 关联，不承担工具专属业务表的职责。
- `deep_search_execution` 是 DeepSearch 一对一当前/终态投影；它保存执行状态、最后序号、Python execution id、
  最终摘要和报告 artifact 引用，不把各阶段事实压回 `stages_json`。
- Python 为搜索、选源、抓取、证据、artifact 和完成阶段提供受限展示描述；Java `DeepSearchPresentationMapper`
  按 kind/schema 逐字段映射，拒绝未知契约，并忽略正文、原始响应、prompt、storage ref 等非展示字段。
- `DeepSearchRuntimeFactService` 在同一事务中完成协议/幂等/序号校验、artifact 登记、运行事实追加和执行投影更新；
  仅在提交成功后才以同一份 presentation 发布 `TOOL_PROGRESS`。
- 真实 ReAct 验收已得到 12 条顺序事实。搜索来源、选源、抓取状态、受限 evidence 和 artifact 已可用于后续
  展示；网页正文和 `storageRef` 未进入 runtime payload，证据 quote preview 限制为 240 字符。

历史段落保留为本阶段最初的设计背景；其中“尚待继续商量”的选择已在该 OpenSpec design 中定稿。
实施前审计的入口为：

- `LedgerRecordingService`、`LedgerFactService`；
- Tool Invocation 的开始/结束生命周期和 repository 能力；
- `ArtifactRuntimeCollector`、`ArtifactRuntimeLedgerRecorder`、artifact 关联字段；
- `RuntimeEvent`、`RuntimeEventDraft`、`RuntimeEventMapper` 和当前 SSE 发布入口；
- `ExecutionLedgerReadService`、`ExecutionReplayService` 与现有 Replay DTO；
- Java `DeepSearchTool`、stream client、最终结果解析和异常处理。

目标链路必须是：

```text
Java 开始 DeepSearch
  -> 预创建持久化 ToolInvocationLedger(status=RUNNING)
  -> 消费一条 Python SSE 领域事件
  -> Java 验证 sequence / schema / invocation 关联
  -> 持久化 ToolProgress 事实或 artifact 关联
  -> 持久化成功
  -> 发布 Java Runtime Event
  -> Live 前端收到事件
```

关键约定：**先持久化成功，后发布 Runtime Event。** 不以纯内存事件、浏览器日志或最终结果数组替代事实。
这样刷新页面、切换会话、进程异常或工具半途失败后，已发生阶段和已产生 artifact 仍能回放。

该阶段至少需要：

1. `RUNNING` 中间态 Tool Invocation：工具刚起动即有稳定 `toolInvocationId`，后续 progress 和
   artifact 都可关联；终态只更新这一条调用事实，不应创建第二条工具调用记录。
2. append-only Tool Progress 事实模型：至少关联 `runId`、`toolInvocationId`、Python `eventId`、
   `sequence`、`phase`、`status`、发生时间、受控 summary/data、持久化顺序。
3. artifact 即时落账：收到 `artifact_created` 后立即用既有 artifact 准入规则保存索引、来源调用和
   storage reference；artifact 已持久化才能对前端声明可查看。
4. 失败/断流/取消的完整处理：HTTP 非成功、非法事件、sequence 倒退/重复、流断开未得到 result、
   Python `error`、Java 取消、artifact 记录失败都要有明确事实和工具终态。
5. 不泄露边界：进度事实和 Runtime Event 只保存/发布安全摘要及结构化计数，不保存网页全文、Prompt、
   原始模型响应、token、密钥或 Python 临时路径。

### 阶段 3 尚待继续商量的决定

以下问题不能由新窗口擅自拍板，应在 proposal / design 中明确：

- Progress 采用新的 `tool_progress_ledger` 子表，还是复用已有 event 事实并提供按 invocation 查询？
  选择必须支持完整历史 Replay，不能只满足当前 Live 页面。
- artifact 落账应遵循既有 artifact 写入 fail-open，还是对 Rich Tool 的 `artifact_created` 建立更强的
  一致性语义？需要区分“研究主流程是否可继续”与“前端是否可声称 artifact 已可用”。
- Python 的 `eventId` 与 Java Runtime Event 的 idempotency / 去重键如何设计，避免网络重连或客户端
  重试造成 progress/artifact 重复落账？
- Java 在 progress 持久化失败时是否中止 DeepSearch，还是继续读取 Python 并把该 run 标记为
  “实时/回放不完整”？这影响“完整 Replay”承诺，必须审慎决定。
- `artifact_created` 与最终 `result.artifacts` 重复到达时，以哪个作为事实来源、如何幂等合并？

## 6. 后续阶段：Replay 与实时前端展示

阶段 4 只能在阶段 3 完整落账后开始。设计目标是“Live 和 History 使用同一个后端拥有的 presentation
契约”，而不是 Live 解析 SSE 日志、History 再另写一套数据库拼接。

```text
Tool Progress / Artifact / Tool Result 事实
  -> DeepSearch 专属 ToolReplayProjector
  -> versioned presentation.kind + presentation.data
  -> Runtime SSE / History Replay DTO
  -> 前端按稳定内容形态渲染
```

`DefaultToolReplayProjector` 仍只负责普通工具。DeepSearch 应有专属 projector，但只在稳定的数据契约
和明确产品价值已经确定后新增，不能为每个工具名预先制造 renderer。

前端体验目标：用户看到“正在搜索”“搜索完成”“正在抓取 2/5”“已核验 8 条证据”“研究证据包已生成”
等自然进度，而不是傻等最终文本。页面可以把同一阶段的开始与完成投影为一个状态块，但底层事实和
Replay 必须保留真实顺序。

阶段 4 需继续讨论：

- 哪些 Python phase 对用户有产品价值，哪些只保留在折叠的技术详情；
- 一个搜索批次、多个 query、多个 Provider、多个 fetch 是否展示为汇总计数还是可展开列表；
- `search_started -> search_completed` 等事件在 Live 卡片中如何替换状态、在 Replay 中如何展示历史过程；
- artifact 卡片何时出现，内容不可读、登记失败、生成后取消时分别如何标识；
- presentation 的版本、限长、分页和敏感字段裁剪如何定义；
- 用户切换聊天窗口再返回时，Live 订阅恢复、已持久化事件补读和最终状态对齐如何保证。

这些问题会影响进度事实字段和 presentation 契约，但不应反向让 Python 传 UI 文案或让前端读取
Python / 数据库内部模型。

## 7. Artifact 内容查看的通用链路

DeepSearch 只负责生产并引用 artifact；它不能私自实现前端文件预览。阶段 5 应在通用 artifact 板块
提供后端拥有的 Content / Preview API，负责：

```text
artifact 元信息查询
-> 权限、范围和可见性校验
-> MIME / 大小 / 内容限长处理
-> Markdown / JSON / 文本等安全预览
-> 前端通用 artifact viewer
```

调用时序应支持实时体验：Python 生成 artifact -> Java 持久化关联成功 -> Runtime Event 发布 ->
前端出现 artifact 卡片 -> 用户按需请求 Preview/Content。不能把完整 artifact 正文塞入 tool observation、
普通 SSE 或默认 Replay 响应。

## 8. 远期记录，不抢当前阶段

### Python 内部 LLM Ledger

未来可在 Python 内部受控记录每次 Planner / Select / Ground / Coverage / Writer 调用的 stage、模型、
参数摘要、耗时、重试、结构化修复类别及安全的输入/输出摘要。它用于运营诊断、质量评估和必要的
可见度分层；不等于把模型思考、Prompt、网页正文、token 或密钥给前端/Java。

当前不要为了此能力污染 Java ledger 或富工具事实链路。先完成用户可见、可回放的运行事实；未来若做，
Python Ledger 必须保持 Python 责任边界，并定义安全的诊断摘要导出策略。

### Java 主 ReAct 工具并发

目前同一 ReAct step 中多个独立普通工具调用仍可能串行执行。这不是 Python DeepSearch 内部并发搜索
的问题。未来单独设计时必须区分可并发的只读无依赖调用与必须有序的调用，并保证 invocation ledger、
observation 拼装顺序、取消、异常、artifact 关联和 Replay 的确定性；不得为优化耗时直接改变 ReAct
状态机。

## 9. 每阶段统一验收标准

任何阶段 apply 前后都应遵守：

1. 先写清楚 scope、non-goals、职责归属、数据契约与失败语义；
2. 不触碰无关普通工具、默认 projector 或前端临时逻辑；
3. 添加覆盖真实失败类别的回归测试，不能只用 happy path；
4. 运行受影响模块的完整测试，并至少进行一次真实 Provider / 前端手工验收；
5. 验证 LLM observation、ledger 事实、artifact、Runtime Event 和 presentation 各自拥有正确的信息，
   不互相偷用；
6. 实施后更新本交接文档中的“当前状态”和已解决/遗留问题，避免新窗口按历史猜测。

## 10. 当前可直接开始的下一任务

下一次新的 Codex 窗口应从 **阶段 4：DeepSearch 专属 Replay 与实时展示** 开始。
建议先使用 `/opsx:explore` 审计已有 `runtime_event_ledger`、`deep_search_execution`、`TOOL_PROGRESS`、
Runtime Event 历史读取与 Replay 入口，确认同一份 versioned presentation 如何被 Live 和历史 DTO 复用后，
再单独 `/opsx:propose`。不要在该 proposal 中实现 artifact 正文预览、下载或 Report 工具。

## 本阶段已建立的边界

Python `DeepSearch` 已从普通同步工具内部逻辑重铸为独立 Rich Research Agent。正式入口是：

```text
POST /api/v1/rich-tools/deep-search/stream
```

它消费独立的 `DeepSearchStartRequest`，输出版本化 `DeepSearchEvent` 与 `DeepSearchResult`，并生成 `research_evidence_package`。请求、事件、artifact descriptor 和最终结果均不引用 Java Tool、Tool Invocation、ledger、replay 或前端 DTO。

Python 对研究工作流、LLM、阶段 Prompt、搜索、抓取、quote 核验、缺口审查、预算、取消、artifact 内容和物理存储负责。Java 后续必须消费 Python 的领域事件，而不是要求 Python 回传 `llmObservation`、`ledgerFacts` 或任何 Java persistence 对象。

## 质量优先的研究循环

`Planner` 只运行一次。它建立问题、维度、来源策略与初始查询；后续不会重复拆分原始主题。

- `quick` 最多一轮。
- `standard` 最多两轮。
- `deep` 最多三轮。

Coverage 为下一轮产生稳定 `gapId`，其中包含问题、缺口类型、优先级、所需证据、补查查询和理由。Python 拒绝没有有效 `gapId`、重复既有查询、只以“信息不足”为理由或依赖已拒绝来源的补查。证据充分时立即提前结束；到达最终轮时保留剩余限制，不得继续开始下一轮。

## Prompt 与安全

Planner、Source triage、Grounding、Coverage 和 Evidence package writer 均有单独可审查的 Prompt 构造函数。每个 Prompt 显式包含系统边界、唯一任务、输入字段语义、研究方法、质量门槛与反例、JSON 输出契约和提交前自检。结构化 schema 只限制形状，Python 还校验预算、sourceId、问题归属、quote 定位、缺口和查询去重。

网页正文、完整 prompt、原始模型响应、token 明细、认证头和密钥只在 Python 内部短暂处理，不能进入事件、最终结果、artifact 摘要或后续 Java Replay。

## 工作流加固（2026-07-30）

DeepSearch 已从单一 Tavily、串行查询和粗粒度阶段摘要升级为可扩展的 Python 研究内核：

```text
ResearchPlan（一次）
-> 同轮多个查询有界并发搜索
-> 多 Provider 候选规范化 / 去重 / 稳定合并
-> 来源选择
-> 有界并发抓取（可选 Jina Reader，失败回退 SafeWebFetcher）
-> quote 定位验证
-> Coverage 或零证据恢复
-> gapId 驱动的有限下一轮，或保守结束
```

`quick`、`standard`、`deep` 仍最多为 1、2、3 轮，但默认搜索/候选/抓取预算已提升为 3/5/3、6/6/5、10/8/8。调用方只能进一步收紧预算；Python 的运行时上限和并发上限仍是唯一权威。显式 `queries` 跳过的是 Planner 对查询文本的改写，不再跳过来源策略：它们允许所有受支持证据类型，避免“查询标为二手资料、策略却只允许官方资料”导致所有候选在抓取前被拒绝。

新增阶段事件是 append-only Python 领域事实：`search_started`、`search_completed`、`source_selection_completed`、`fetch_started`、`fetch_completed`、`evidence_verified` 与 `coverage_reviewed`。后续 Java 必须持久化每一个事实后才发布 Runtime Event；Live UI 可以将其压缩成当前状态，Replay 则必须保留开始、完成和失败的完整顺序。

Python 在存在候选与预算时，允许在模型明确空选源、超时、结构化输出无效或有效选择为空时执行受控后备抓取。候选集外 sourceId 与越界问题提议本身仍必须拒绝，但不得连带丢弃真实候选；来源类型标签不再是拒绝理由。后备抓取从不直接形成 evidence，仍要通过 URL 安全、正文提取和 quote 定位验证。零候选、空选源、抓取失败和 quote 不成立都会进入 Coverage；只有存在明确、不重复且有边际价值的 gap 时才进入下一轮。

## 真实运行验证后的待优化项（2026-07-30）

一次真实 ReAct 调研验证表明，Java/Python 的 DeepSearch 请求契约已经恢复为“Java 只传研究意图，Python 自主决定 quick 默认预算与工作流细节”。但该验证也区分出了以下三类问题，后续不得混为单一的“搜索失败”或“超时调大”问题处理：

1. **Python 抓取韧性（已部分修正，仍需真实验收）**：首轮曾在获得 15 个候选来源后只选择了 1 个页面；该页面抓取超时后没有从同一合法候选集合中补选来源，最终得到零正文和零 evidence。当前已具备“主选抓取失败后从同批合法候选补抓”和“选源不可用时受控 fallback”的恢复路径，且 `preferredDomains` 仅影响排序。后续真实验收要继续验证：已选来源全部抓取失败或成功抓取数低于最低核验需要时，候补是否在剩余预算内覆盖不同问题并保留所有失败事实。候补仍必须遵守来源合法性、去重、剩余预算、URL 安全、正文提取和 quote 核验，不能把候补抓取直接当作证据。
2. **Python 研究模型可靠性与诊断**：另一次执行完成 Planner 与搜索后，在 `source_selection` 阶段发生研究模型请求超时。后续需要在 Python Provider 边界提供受控重试和安全诊断，至少能区分 stage、错误类别、HTTP 状态（如可得）、重试次数与是否耗尽；不得把密钥、完整 prompt、原始网页正文或原始模型响应泄露给 Java SSE、普通 observation 或前端。
3. **按问题的 Coverage 终态**：一次执行虽获得 8 条 evidence，却只有一个 research question 得到充分支持，其他字段设计类问题仍缺少 verified evidence；但最终状态被标记为 `completed/coverage_sufficient`。Coverage 必须按 question/gap 判断最低证据门槛：全部核心问题满足才可 `completed`；有可靠产出但仍存在未覆盖核心问题时应为 `partial_success`；零可靠证据时不得伪装成功。

### 独立的 Java Agent Runtime 后续优化：同批工具调用并发

真实日志还确认：当主 ReAct 模型在同一个 step 一次返回多个独立的 `web_search` 或 `web_fetch` tool call 时，当前 Java 执行器按调用顺序串行执行。该行为不影响 Python DeepSearch 内部“同轮多 query 有界并发”的正确性，但会显著拉长主 ReAct 的补救路径。

此项**仅记录，不在当前 DeepSearch Python 工作流改动中实施**。未来应作为 Java Agent Runtime 的独立 OpenSpec change 审计和设计，前提是能够明确区分可并发的只读、无数据依赖调用与必须有序的调用，并同时保证：每个工具调用独立 ledger 记账；LLM 可见 observation 的确定性拼装顺序；取消、超时、异常与 artifact 关联不丢失；Replay/Runtime Event 仍以稳定序列回放。不得因为追求并发而直接改变现有 ReAct 的状态机语义。

## Artifact 与后续 Java 接入

Python 用临时文件和原子替换发布 `research_evidence_package`。发布成功且 MIME、大小和 hash 已计算后才发出 `artifact_created`。存储 scope 使用 `ArtifactStorageScope`，不依赖通用工具的 `ToolContext`；旧工具只通过兼容映射复用该 storage。

下一阶段的 Java 专属 DeepSearch Tool 应完成以下链路：

```text
预创建 ToolInvocationLedger(RUNNING)
-> 调用 Python SSE
-> 每个阶段/产物先持久化为运行事实
-> 再发布 Java Runtime SSE
-> 生成 Rich Replay 和受控 ReAct observation
```

必须坚持“先持久化，再向前端发布”。本阶段不修改 `DefaultToolRunner`、`PythonToolAdapter`、`DefaultToolReplayProjector` 或前端。完成 Java 专属切换后，应在同一变更中删除临时 `deep_search_tool` 同步包装、其 registry 注册和 Java 同步配置，不能长期维护两条正式入口。

## 阶段 4 完成状态（2026-08-05）

Java 专属 DeepSearch 的 Runtime Event / Replay / 前端展示闭环已完成。每条成功提交到
`runtime_event_ledger` 的过程事实都以不可变 `runtime_event_id` 作为 `TOOL_PROGRESS` 稳定身份：
Live SSE 的 `eventId` 与 `payload.runtimeEventId` 相同，History Replay 复用同一 ID 和同一份受控
presentation。

`DeepSearchRuntimeReplayProjector` 只读取账本中已经提交的事实，并通过
`DeepSearchPresentationMapper.restore` 重验 kind、schema 与受控字段；绝不原样发送 `payload_json`。
`RuntimeReplayAssembler` 负责将调用内 Progress 按 `sequence_no` 插在 `TOOL_RESULT` 前，孤立事实不丢弃但
标识为不完整。`runtime_event_ledger` 仍是 Rich Tool 通用的 append-only 过程事实基础设施；
`deep_search_execution` 只保留 DeepSearch 的一对一执行状态与终态投影，二者职责不重叠。

当前前端 renderer 支持搜索候选、来源选择、抓取状态、受限证据、artifact 关联和研究完成摘要六类
`deep_search.*.v1`。前端不解析 Python SSE、工具名或数据库 JSON；未知 presentation 受控降级。正式
`ARTIFACT_CREATED` 保持唯一主要产物卡片，`deep_search.artifact.v1` 只表示过程状态并以 `artifactId` 关联。

断线处理已固定为“History 回补已提交事实”：SSE 异常且没有终态时读取单 Run Replay 并原子替换本地事件；
回补后若 Run 仍在执行，UI 明确提示连接已断开，不能假装继续实时订阅。运行中 SSE 续订、artifact
正文预览/下载/鉴权、OSS 和通用多工具并发仍是后续独立变更，不能在维护本链路时以兼容代码混入。

真实环境已完成一次完整 DeepSearch ReAct Run 和一次非终态客户端断开验证：Live 过程帧、MySQL
`runtime_event_ledger`、History Replay、正式 artifact 的 stable ID / artifact ID 关系一致；回放展示数据不含
存储引用或正文。
