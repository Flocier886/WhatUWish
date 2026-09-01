## Context

当前 DeepSearch 的 Python 主链由 `DeepSearchService`、六个薄 Node、`EvidenceCollectionService`、严格 JSON Schema LLM client、多个内部模型和五类 Prompt 共同组成。它在一次调用中执行 Planner、LLM 选源、抓取、Ground quote 映射、Coverage Review 与最多三轮补查。

这套链路的核心故障模式已经出现：搜索和正文抓取已成功，但 Ground 模型未完成时，`EvidenceCollectionService._select_fetch_and_ground` 将 `evidence` 置为空，后续流程按“没有研究材料”交付。该处理把“模型没有完成结构化归因”错误地等同为“没有可交付来源”。

Java 侧的 DeepSearch Rich Tool 并不依赖内部 Planner/Ground/Coverage 状态。它消费稳定的 `deep_search_event.v1`、`deep_search_result.v1`、Artifact 描述和有限的展示投影，再负责 Ledger、Live SSE 与 History Replay。因此 Python 可以重构内部而不更换 Java 运行协议。历史 Run 仍包含旧展示类型，不能删除 Java/前端的旧投影兼容。

## Goals / Non-Goals

**Goals:**

- 让 DeepSearch 的常规路径可在少量文件中完整阅读：确定性查询、搜索、选源、抓取、一次来源综合、Artifact 交付。
- 已抓取正文必须在综合模型失败时保留为可读的来源材料包，不能退化为零证据空结果。
- 保留搜索 Provider、SSRF 防护、Safe Fetch/Jina Reader 回退、Artifact、Rich SSE、Ledger、Live 与 Replay 的有效边界。
- 删除仅服务旧多 LLM 节点的 `research/` 与 `deepsearch/nodes/`，消除跨 Rich Tool 对 Research 命名的错误依赖。
- 保持新旧 SSE/result 外壳兼容，允许历史 DeepSearch Run 正常回放。

**Non-Goals:**

- 不进行 Java 全目录重排、Rich Tool 通用框架重写或 Ledger 模型重构。
- 不新增 GraphRAG、Rerank、向量检索、网页全文长期存储或新的搜索 Provider。
- 不将 DeepSearch 变成 Report Tool；正式 HTML/Slides 等交付仍属于 Report。
- 不新增前端大视觉重构，也不让前端按工具名解析 Python 内部动态字段。
- 不修改用户当前未提交的图片工作台或 Report 修复内容。

## Decisions

### 1. 采用 master 对标的有限研究主链

新主链为：

```text
DeepSearch 请求
 -> master query_decompose_think_prompt
 -> master query_decompose_prompt
 -> 并发 Search Provider 搜索与 URL 去重
 -> preferredDomains 优先、跨域优先的确定性选源
 -> 有界并发安全抓取
 -> 未达轮次/资源预算时以 master reasoning_prompt 判断是否补查
 -> master answer_prompt 一次来源综合
 -> Markdown Artifact + Rich SSE/result
```

`topic/questions` 是调用输入，不替代复杂自然语言任务的查询拆分。系统直接迁入 master 的两步查询分析与列表生成，不重新发明 Planner 模型；每轮仅在既有材料不足且仍有预算时，使用 master 的 reasoning Prompt 生成一个补充查询。多问题超出当前预算时保留稳定截断与去重，而不是恢复旧的 Gap 状态机。

隔壁 master 的实际生产主链是查询拆分、搜索/抓取、有限 reasoning 补查和最终 answer。本项目直接迁入该核心，同时保留本项目已有的安全抓取、Artifact 和运行时交付边界。替代方案是恢复旧 Ground fallback，但那仍保留五个中间模型点和碎片目录，不能解决复杂度与可控性问题。

### 2. 深度定义为有限研究轮次与资源预算

`quick`、`standard`、`deep` 分别具有 1/2/3 轮 master-style 检索机会，同时控制总查询数、每查询候选数和抓取数。每轮不建立 Planner、Coverage 或 Gap 对象；第二、三轮只由 reasoning Prompt 在材料不足时给出一个补充查询，最终只有一次 answer Writer 综合。

这保留产品可见的研究深度差异和 master 已有的补查能力，同时避免旧版自造节点与状态机成倍增加不稳定点。调用方仍不得透传内部搜索、抓取或模型预算。

### 3. 已抓取来源是独立交付事实

Writer 使用抓取的正文片段、来源目录和用户问题生成 Markdown 研究摘要，并在输出中使用来源标识。Writer 失败、超时或上游不兼容时，服务必须生成确定性的来源材料包，至少包含研究范围、每个成功抓取来源的标题、URL、正文摘要/受限摘录和限制说明。

Writer 的最终写作 Prompt 直接复用隔壁 master `reactor_tool/prompt/deepsearch.yaml` 的 `answer_prompt`，本项目只替换用户问题、来源材料、当前日期和输出长度占位符；不再自行缩写或重写该核心 Prompt。由于 Writer 是单次多来源长文本综合，它使用独立的长请求预算；超时、传输异常、上游不可用、HTTP 异常、空响应和格式异常必须以安全错误码保留在 partial 终态及来源材料说明中，不能只吞成“自动综合未完成”。

有一个或多个成功抓取来源时，终态必须是含 Artifact 的 `terminal_completed` 或 `terminal_partial`；选择 `terminal_partial` 时要如实说明“来源已交付，自动综合未完成/材料有限”。只有搜索不可用、没有任何候选或 Artifact 保存失败等无法形成来源交付的情况才进入失败终态。

不再以严格 quote 物理定位作为文件交付的硬前提。来源 URL、标题、抓取状态和正文长度仍属于受控事实；模型不能伪称资料未表达的内容。

### 4. Python 领域和公共运行时目录收口

最终目录责任：

```text
app/deepsearch/
  models.py          # DeepSearch 输入、候选、抓取、结果、事件与设置模型
  service.py         # 单主链、预算、搜索、确定性选源、抓取、交付
  llm_client.py      # 一次综合 Writer 的 OpenAI-compatible 调用
  prompts.py         # 一个来源综合 Prompt
  presentation.py    # 受控 Rich presentation 构建
  execution.py       # 取消与单调事件发布
  settings.py        # deepsearch-runtime 配置解析与旧配置兼容

app/runtime/
  models.py          # 跨 Rich Tool 的 Pydantic camelCase 基类
  http_utils.py      # 跨 Rich Tool 的受控上游错误摘要

app/tools/
  search_provider.py
  content_fetcher.py # 取消 Research 前缀，保持安全抓取职责
```

`report` 与 `image_generation` 当前误依赖 `app.research.models.ResearchModel`，必须改为公共 `app.runtime.models.RuntimeModel`；Report 的错误摘要也必须迁到 `app.runtime.http_utils`。这样 `app/research/` 可以完全删除，而不是留下名为“research”的通用垃圾桶。

配置主段迁为 `deepsearch-runtime`；`ResearchRuntimeSettings` 迁为 `DeepSearchRuntimeSettings`，并在加载时兼容旧 `research-runtime`，优先新段，防止用户现有 `application.local.yaml` 立即失效。示例和默认 YAML 应更新为新段。

### 5. 新运行缩减阶段，历史投影保留兼容

新调用只发出必要的追加事实：

```text
research_started
search_started / search_completed  -> deep_search.search_results.v1
fetch_started / fetch_completed    -> deep_search.fetch_results.v1
artifact_created                   -> deep_search.artifact.v1
research_completed                 -> deep_search.completed.v1
```

`source_selection_completed`、`evidence_verified`、`coverage_reviewed` 不再由新主链发送。Java `DeepSearchPresentationMapper` 和前端 adapter 暂时保留旧 `source_selection` / `evidence_summary` 分支，只用于历史 Ledger Replay；不能因为代码精简使既有 Run 失去展示。

新 `fetch_results` 与 `completed` 文案必须使用“来源已抓取”“研究材料/摘要已交付”等准确表述，不能把没有执行的 quote 验证说成“证据已核验”。Java observation 也应改为来源材料数量，避免以 zero evidence 错误贬低已抓取交付。

## Risks / Trade-offs

- [取消 quote 物理定位后，单条结论的机械可验证性降低] -> 保留来源 URL、正文抓取状态和限制；Writer Prompt 限制为基于提供材料写作；正式 Report 仍由用户/后续能力承担更高交付要求。
- [一次 Writer 仍可能受模型上游影响] -> Writer 不再决定是否交付；失败时生成确定性来源材料包并发送 `terminal_partial`。
- [删除 `research/` 会影响 Report 和 Image Generation] -> 先迁移唯一公共基类与错误摘要，再通过全仓 `rg` 和定向测试确认无旧导入。
- [旧 Run 的阶段种类多于新 Run] -> 只停止新事件生成，保留 Java/前端 mapper 的旧读取兼容与相关回放测试。
- [配置段更名可能影响本机部署] -> loader 同时读取 `deepsearch-runtime` 和旧 `research-runtime`，新段优先；不读取或输出密钥。
- [搜索/抓取内容仍有网络不确定性] -> 沿用 Provider 重试、候选 URL 规范化、SSRF 防护、Reader 回退、超时、大小与并发限制。

## Migration Plan

1. 先添加新 DeepSearch 领域模型、设置和单次 Writer，并用替身覆盖成功、Writer 失败、抓取失败和 SSE 顺序。
2. 将现有搜索/安全抓取能力接入新主链，保持请求/结果/SSE 版本不变。
3. 迁移 Report 与 Image Generation 的公共运行时依赖，再删除 `app/research/` 与 `app/deepsearch/nodes/`。
4. 更新配置默认段与本地示例，同时验证旧 `research-runtime` 仍可启动。
5. 对新调用最小调整 Java observation/前端文案；保留旧阶段 mapper，回放一条旧形态模拟事实和一条新形态事实。
6. 执行 Python 定向和全量测试、前端相关测试；由用户通过正常 Runtime 对真实搜索任务进行最终验收。失败时可回滚本变更，旧 Python 目录和配置仍完整恢复。

## Open Questions

- 无阻塞性设计问题。`terminal_completed` 与 `terminal_partial` 的精确判定将以“是否至少抓到一条来源、是否完成自动综合、是否成功保存 Artifact”为实现测试边界，不增加新的 Java 枚举或数据库字段。
