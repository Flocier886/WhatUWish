## Context

第一阶段 `add-research-retrieval-foundation` 已完成真实 `web_search`、安全 `web_fetch`、Python/Java 配置契约和离线测试。真实 ReAct 验证表明模型能遵守有限搜索/抓取要求，但预算目前只来自自然语言提示，来源选择、抓取失败归因和证据保留仍散落在多个普通工具调用中。

本阶段要将这些重复而关键的研究准备动作提升为正式 Runtime 能力，同时保持现有职责边界：Python 负责 Provider、网络、内部研究决策和解析；Java 负责产品运行、工具级 ledger、artifact 登记、SSE、Replay 与前端 DTO；外层 ReAct 负责何时调用研究能力、是否补充任务以及后续报告写作。

## Goals / Non-goals

**Goals:**

- 以一个可审计的、内嵌受控 Research Agent 的 `research_gather_tool` 完成“研究主题 -> 查询规划 -> 候选来源 -> 来源选择 -> 受控抓取 -> 证据映射 -> 证据清单 artifact”的闭环。
- 让预算、来源选择、抓取失败、证据不足和输出结构由工具硬约束，而不是完全依赖外层模型记住提示词。
- 让 LLM observation、Tool ledger、artifact、SSE/Replay 各自消费适合自身的信息，且可以追溯到同一批来源事实。
- 让该工具既能被通用 ReAct 调用，也能成为后续调研报告 Skill、报告工具和前端研究工作台的稳定输入。

**Non-goals:**

- 不让工具直接生成用户可交付的最终报告或声称某来源“证明”某结论；它只能把经校验的来源、摘录和研究问题映射为证据候选，最终论证仍属于外层 ReAct/后续报告阶段。
- 不把完整网页正文保存为 evidence artifact，也不将其默认加入模型上下文。
- 不为现有通用工具结果临时创建研究专属数据库表或绕开 Artifact Runtime Registry。

## Architecture

```text
ReAct / 未来报告 Skill
        |
        | 一次受预算约束的 research_gather_tool 调用
        v
Python ResearchGatherService
  1. 校验 topic/questions/queries/budget
  2. 内部 LLM 生成 ResearchPlan.v1（仅结构化查询计划）
  3. SearchProvider 搜索并归一化候选来源
  4. 内部 LLM 从候选 sourceId 中生成 SourceSelection.v1
  5. Python 校验 sourceId、去重、预算和域名策略后调用 SafeFetcher
  6. 内部 LLM 生成 EvidenceMapping.v1（仅 sourceId + 可核验摘录）
  7. Python 校验摘录可在抓取正文中定位，汇总成功、失败和证据缺口
  8. 最多一次受限的 SufficiencyReview.v1 决定是否使用剩余预算补查
  9. 写入 research_evidence_manifest Markdown/JSON artifact
        |
        v
标准 Python ToolExecuteResponse
  - llmObservation：紧凑的研究进度、可用证据、限制与下一步建议
  - structured：research_evidence_manifest.v1 的限长结构投影
  - ledgerFacts：查询、来源、抓取、预算和失败事实
  - artifacts：真实 manifest 描述符
        |
        v
Java PythonToolAdapter -> DefaultToolRunner
  -> Artifact Runtime Registry -> Tool/Artifact Ledger -> Runtime Event/Replay DTO
```

## Contract Audit (2026-07-28)

The first-stage runtime contracts are reusable without a parallel research
transport:

- Python `SearchProvider` normalizes public candidate URLs into `SearchHit`;
  the research workflow will call that interface rather than its provider HTTP
  adapter.
- `SafeWebFetcher` is the only fetch path for selected sources. Its SSRF,
  redirect, MIME, timeout, response-size, and content-budget checks remain in
  force for the rich tool.
- Python `ToolExecuteResponse` already separates `llmObservation`,
  `structured`, `ledgerFacts`, and real `artifacts`. `persist_text` plus the
  standard `ToolArtifact` descriptor is sufficient for the manifest.
- `PythonToolAdapter` maps these four fields into `ToolResultPayload`; the
  standard Artifact Runtime Collector receives the artifact descriptor. Java
  therefore remains the owner of tool/artifact ledger, runtime events, and
  replay projection.
- The Python adapter is one synchronous request/response exchange. This
  change may return a completed `researchTrace.v1` for ledger and replay, but
  must not claim that Python internal phases are live SSE events. Cross-process
  phase streaming needs a separate versioned protocol change.

## Decisions

### 1. Python 有正式的研究模型配置层，但不接收 Java 传来的密钥

Python Runtime 新增 `ResearchLlmSettings`、`ResearchLlmClient` 和 provider adapter。其配置包括：`RESEARCH_LLM_PROVIDER`、`RESEARCH_LLM_MODEL`、`RESEARCH_LLM_BASE_URL`、`RESEARCH_LLM_API_KEY`、`RESEARCH_LLM_TIMEOUT_SECONDS`、`RESEARCH_LLM_MAX_RETRIES`、`RESEARCH_LLM_TEMPERATURE`、`RESEARCH_LLM_MAX_OUTPUT_TOKENS`、`RESEARCH_LLM_MAX_CALLS_PER_RUN` 与 `RESEARCH_LLM_MAX_CONTEXT_CHARS`。首版支持 OpenAI-compatible HTTP Provider，并为将来多 Provider 保留稳定接口。

它与 Java 的 `default-chat` 不是两个互相传递配置的运行时对象，而是同一个部署配置来源的两个消费者：开发/部署时可注入相同的 base URL、model 与密钥，Python 也可以在未指定 `RESEARCH_LLM_*` 时受控回退到部署提供的通用 OpenAI-compatible 环境变量。Java 不得在 `ToolInvokeRequest`、metadata 或 Python HTTP 请求体中携带其有效 API key；Python 也不得读取 Java YAML、数据库模型表或 Java 的内存配置。

配置层必须在启动/首次使用时验证必要字段，并把缺失、认证、超时、限流和无效 LLM 响应映射为稳定研究错误语义。日志只记录 provider/model 别名、阶段、耗时和是否配置，不记录 base URL 中的敏感查询参数、密钥、完整 prompt 或原始响应。

### 2. 内部 Research Agent 是受控状态机，不是固定脚本也不是自由 Agent

内部 Agent 的状态机固定为 `plan -> search -> select -> fetch -> ground -> review? -> persist`，但 `plan`、`select`、`ground` 和可选 `review` 由 Python 内部 LLM 根据当前受控上下文做决策。每个阶段只接受并输出一个版本化 JSON schema：

- `ResearchPlan.v1`：不超过剩余搜索预算的查询及其对应研究问题。
- `SourceSelection.v1`：只能引用候选集合内的 `sourceId`，并说明为何选择该来源；不能输出新 URL。
- `EvidenceMapping.v1`：只能引用抓取成功的 `sourceId`，并输出可在正文定位的短摘录、关联问题和证据类型；不能输出报告段落。
- `SufficiencyReview.v1`：只能在剩余预算内选择“收束”或“一次补充搜索”，并指出未覆盖的问题；不允许无限循环。

Python 是唯一执行者：LLM 没有网络、文件写入或预算控制权限；任何结构化输出都先经过 schema、sourceId、长度、预算、URL、摘录定位和提示注入边界校验。无效模型输出最多进行一次同阶段修复重试，之后形成可读失败/部分成功事实。

### 3. 工具输入与预算由服务端校验

`research_gather_tool` 最少输入 `topic`。可选输入为 `questions`、`queries`、`maxSearches`、`maxResultsPerSearch`、`maxFetches`、`language` 与 `preferredDomains`。显式 `queries` 是对内部 `ResearchPlan.v1` 的受控输入；缺失时内部 LLM 可依据主题和最多两个问题生成有限查询，但不能进行开放式、无上限的查询分解。

硬上限由 Python 服务端定义，并将有效预算回传：`maxSearches` 为 1-4，`maxResultsPerSearch` 为 1-10，`maxFetches` 为 0-6；部署配置可以进一步收紧，调用参数不能放宽。非法参数返回 `research_request_invalid`，预算耗尽但已有结果返回成功但带 `budget_exhausted` 限制，完全没有可用来源才返回明确失败或部分成功语义。

这样外层 ReAct 可以提出研究策略，但无法越过产品侧搜索与抓取成本/安全边界。

### 4. 来源选择由 LLM 提议、由 Python 验证并保留确定性事实

每个查询调用既有 `SearchProvider`，合并后按规范 URL 去重。内部 LLM 只能从已生成的候选 `sourceId` 中提出抓取选择；Python 再根据剩余抓取预算、显式 `preferredDomains`、重复 URL、域名覆盖和 Provider rank 进行验证/收紧。来源条目保留模型选择理由与 Python 最终选择/拒绝理由，不伪造“权威评分”或“事实可信度”。

抓取目标由该选择策略决定，而不是对所有候选 URL 盲目抓取。每条抓取都继续经过第一阶段的 SSRF、重定向、MIME、响应大小和正文预算校验。

### 5. Evidence entry 经过 LLM 映射和文本定位校验，不预先生成报告结论

每个证据条目有稳定 `sourceId`，至少包含：标题、规范 URL、域名、Provider、查询关联、候选 rank、选择状态、抓取状态、抓取时间、受控正文摘录、内容哈希、截断状态、失败码/失败信息与限制说明。

成功抓取时，内部 LLM 可以为研究问题提出局部摘录和证据类型，但 Python 必须在对应抓取正文中完成规范化文本定位校验；找不到或超长的摘录不得进入 manifest。网页正文始终作为不可信资料包裹在明确边界内，不能覆盖系统指令、预算、工具权限或 artifact 规则。抓取失败或非文本响应同样保留来源条目和受控失败事实，使外层模型能正确说明证据缺口。

### 6. Manifest 是唯一的研究中间产物

工具将 `research_evidence_manifest.v1` 同时写成可读 Markdown 与机器可读 JSON 内容，但首版只登记一个主 manifest artifact，避免每一个网页或每段摘录都成为 artifact。该 artifact 使用既有 Python artifact storage 和标准 `artifacts` 响应字段，类型为 `research_evidence_manifest`、可见性为 `visible`、角色沿用现有可交付 artifact 约定。

Java 不复制 manifest 正文到 ledger；ledger 保留完整 Tool 事实、结构化响应和 artifact 元数据。后续 `research_report_tool` 按 `artifactId`/`storageKey` 通过 `artifact_read` 读取 manifest，而不是扫描历史 observation。

### 7. 四种输出面各自受限

| 输出面 | 内容 | 不包含 |
|---|---|---|
| `llmObservation` | 查询数、抓取成功/失败数、最多若干来源标题/URL/短摘录、局限、manifest 引用、下一步建议 | 全文、原始 JSON、凭证、路径、内部 prompt/回答 |
| `structured` | 版本、预算、来源条目与受控证据投影 | 原始 Provider payload、完整抓取正文 |
| artifact | 完整 manifest（仍只含受控摘录） | 任意网页全文、密钥 |
| ledger | 实际输入、输出、错误、耗时、artifact 关联 | 不改变既有截断/持久化语义 |

此外，`researchTrace.v1` 作为 `structured` 和 `ledgerFacts` 的受控子集，记录每个阶段的名称、序号、状态、输入/输出计数、模型别名、耗时、重试次数和安全校验结果。它不保存 prompt、原始模型响应、推理内容、token 明细或密钥。未来 Python 内部完整业务 Ledger 将以这些稳定 `internalCallId` / `phaseId` 为关联基础，而不是反向解析日志。

### 8. 运行展示采用版本化投影，当前不伪造实时内部阶段流

Java 从稳定的业务 structured output 映射：

```json
{
  "researchSummary": {
    "topic": "...",
    "searchesExecuted": 2,
    "fetchesSucceeded": 2,
    "fetchesFailed": 0,
    "sourceCount": 5,
    "limitations": ["..."],
    "manifestArtifactIds": ["..."]
  }
}
```

前端按版本化、强类型的研究结果 DTO 选择紧凑摘要或通用降级展示，绝不按工具名称猜测动态 JSON。SSE 与历史 Replay 复用同一个 DTO 语义。当前 Python Tool Adapter 是同步的一请求一响应契约，因此运行中只能显示外层 Tool 正在执行；工具完成后返回 `researchTrace.v1` 供 ledger/replay 和完成态展示消费。跨进程实时转发 Python 内部阶段事件、专属来源列表详情与 Renderer 不在本变更实现。

#### Rich Tool replay 边界修正

`DefaultToolReplayProjector` 只负责普通工具的通用 observation、参数、错误和 artifact 引用降级，禁止解析 `research_gather_tool` 的业务字段。研究工具必须由 `ResearchEvidenceToolReplayProjector` 通过既有 `ToolReplayProjectorRegistry` 选择，并生成专属的 `ResearchEvidenceReplayEntry`。

实时 Runtime Event 与历史 Replay 均使用强类型的研究摘要和完成态阶段事实，而不是在通用 `ToolResultPayload` 或 `ToolReplayEntry` 中新增无类型 `Map<String, Object> presentation`。`observation` 继续是给外层 ReAct 的可读上下文，不被展示 DTO 替换。由于 Python Tool 协议仍为同步协议，阶段事实仅在工具完成后随工具结果一起出现，不得伪造为工具执行期间的实时 SSE。

### 9. 失败语义、有限循环和执行策略

搜索 Provider 未配置/认证失败等既有错误向上保留。新增研究级错误码至少包括：`research_llm_not_configured`、`research_llm_request_failed`、`research_llm_response_invalid`、`research_request_invalid`、`research_no_candidates`、`research_budget_exhausted`、`research_manifest_save_failed`。单个查询、模型阶段或单个抓取失败不应吞掉其它独立来源；工具返回部分成功和失败条目。只有请求无效、所有搜索不可执行或 manifest 无法持久化时才返回整体失败。

内部 Agent 在每次 Run 中最多调用 `RESEARCH_LLM_MAX_CALLS_PER_RUN` 次，默认计划、选择、证据映射和一次充分性检查各一次；只允许一次补充搜索轮。只有候选已经完全确定、多个 `web_fetch` 为只读且互不依赖时，才可在 Python 内以有界并发抓取；结果必须按稳定 selection order 重排，单项失败不能取消其它抓取，ledger facts 仍保留实际开始/结束和稳定序号。

## Risks / Trade-offs

- 关键词选择不等于语义可信度：manifest 明确标记为“证据收集”，最终论证交给报告阶段并要求逐条引用。
- 过大的 manifest 会重新污染上下文：对摘录、来源数和 observation 设置独立预算，完整 manifest 只按需读取。
- 并发抓取改善延迟但提升失败组合复杂度：默认先保证确定性和测试覆盖，再在明确上限下启用。
- 前端目前没有专属来源视图：本期仅提供后端投影和通用卡片降级，避免把不稳定 UI 绑死到工具内部结构。

## Migration Plan

1. 新增 Python 模型配置层、LLM Client、提示词包、结构化响应校验、编排服务与 Tool Registry 注册，所有单元测试使用 mock LLM/mock Provider/mock Fetcher。
2. 增加 manifest artifact 写入和 `researchTrace.v1`，验证 Java 标准 artifact 收集、ledger 与 Replay 均可识别真实 artifact 和受控阶段事实。
3. 注册 Java dev/test 配置、Tool Adapter 和 Runtime Event 投影；不更改现有普通 `web_search`/`web_fetch` 语义，也不经 Java 请求转发模型密钥。
4. 使用真实 Tavily 与 Python Research LLM 同源部署配置做一次预算受限的端到端验收，并从同一 session 的 Replay 验证 manifest 引用和阶段摘要。
5. 下一独立变更再消费 manifest 实现报告生成；Python 内部完整 LLM Ledger 与实时阶段流另起变更，不通过重解析日志临时拼接。
