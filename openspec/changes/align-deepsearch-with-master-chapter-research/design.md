## Context

本项目当前 DeepSearch 位于 `ai-agent-station-study-tools-python/app/deepsearch/`，已经具备 Rich Tool SSE、受控搜索与抓取、Artifact Storage、Java Runtime Event、Ledger、Live 和 History Replay。当前 `DeepSearchService` 会并发搜索多个 query、并发抓取来源，但抓取完成后仍把所有 `FetchResult` 拼成一个全局材料字符串交给单个 Writer；Writer 既要处理来源，又要完成最终报告写作。

参考项目 `D:/JavaStudy/ai-agent-master-02/ai-agent-master` 的 DeepSearch 已将宽泛任务拆为多个章节（Chapter）。章节由 `query_process.py` 规划，每个章节拥有自己的研究任务和 `search_queries`；`deepsearch.py` 使用 `ChapterState` 并发运行章节；`chapter.py` 在章节内完成搜索、文档去重、章节摘要和可选轻量反思补搜；最终只合并章节摘要。相关完整 Prompt 位于 `reactor-tool/reactor_tool/prompt/deepsearch.yaml`。

这次变更是一次 master 对齐和必要适配，不是重新发明研究流程。DeepSearch 仍是 ReAct 可调用工具，不是主 Agent，也不建设通用子 Agent 平台。现有 Java/Python Rich Runtime 合同、Artifact Ledger、存储安全边界和 Live/Replay 事实优先规则必须继续有效。

## Goals / Non-Goals

**Goals:**

- 直接搬运 master 的章节状态、章节查询规划、章节并发研究、章节摘要、轻量反思补搜、章节合并和完整相关 Prompt，再按本项目协议做局部适配。
- 让每个章节/研究维度先处理自己的搜索材料，最终 Writer 或合并阶段主要接收章节摘要、关键事实和来源引用关系，而不是所有来源正文。
- 保留 query 与章节的可追溯关系、章节与来源的可追溯关系，以及最终 Artifact 的来源交付能力。
- 复用现有搜索 Provider、Safe Fetch、预算、取消、Artifact、Rich SSE、Runtime Event、Ledger、Live、Replay 和前端展示边界。
- 对旧单主链中没有继续价值、职责重复或阻碍 master 对齐的对象、方法和 Prompt 做必要减法，并通过测试确认没有丢失安全和运行时职责。
- 对章节并发、章节失败、Writer 失败和部分结果交付建立清晰、可测试的行为。

**Non-Goals:**

- 不把 DeepSearch 变成通用子 Agent 调度平台，不新增独立子 Agent 权限、Ledger 或通用回传协议。
- 不恢复已经删除的 Planner/Ground/Coverage/Gap 复杂状态机，不把章节模型扩展为新的复杂研究图编排。
- 不修改 Java 主 Agent 的同一步多工具并发，不把它与 DeepSearch 内部章节并发合并处理。
- 不重新设计搜索 Provider、SSRF 防护、Artifact Storage、对象存储、Report Tool 或普通 Agent Context。
- 不让原始网页正文、完整 Prompt、原始模型响应、token、内部路径或 storage locator 进入公开 observation、Runtime Event、Replay 或前端状态。

## Decisions

### 1. 以 master 的章节实现作为核心来源

优先迁移以下真实实现，而不是根据概念另写一套等价架构：

- `tool/deepsearch.py` 的 `ChapterState`、章节并发调度、事件队列和单章节生命周期；
- `tool/search_component/query_process.py` 的章节结构解析、兼容回退和搜索词规范化；
- `tool/search_component/chapter.py` 的章节材料格式化、章节摘要、章节反思更新和章节合并；
- `prompt/deepsearch.yaml` 的 `chapter_structure_prompt`、`chapter_summary_prompt`、`chapter_reflection_summary_prompt`、`chapter_merge_prompt`，以及仍由本项目保留的查询/最终回答 Prompt；
- master 搜索组件中与并发 query、文档去重、正文整理有关的可复用实现。

适配只处理本项目已有的 Provider 接口、`ContentFetcher`/`WebFetchTool` 安全边界、同步/线程执行模型、Pydantic 领域对象、取消令牌、Artifact 和 Rich Event 协议。适配代码必须说明为何不能直接使用 master 原实现；没有实际边界差异的部分直接搬运。

### 2. 章节是研究分支，query 是章节内部输入

章节不等同于一个独立通用 Agent，也不要求每个 query 单独创建一个完整分支。规划结果应至少包含：章节 ID、标题、研究任务、顺序和一个或多个搜索 query。章节之间并发；章节内部的多个 query 沿用 master 的并发搜索与去重。

目标结构为：

```text
研究任务
  -> master-style 章节规划
  -> ChapterState[]
       -> 每章 query[] 并发搜索
       -> 本章文档去重与正文整理
       -> 本章摘要
       -> 可选本章反思 + 新 query + 摘要更新
  -> 按章节顺序合并摘要
  -> Artifact / Result / Runtime 交付
```

本项目的 `topic/questions/researchDepth/preferredDomains` 仍是外部请求输入；章节规划负责把宽泛任务转换为研究维度，不能让调用方透传内部章节预算或任意模型控制参数。

### 3. 章节先总结，最终阶段不重新消费全部原文

每个章节完成搜索和安全抓取后，使用 master 的章节摘要 Prompt 对本章资料进行局部整理。章节摘要必须包含能支撑最终报告的核心事实、受控来源标识/链接和必要限制。最终合并阶段接收按章节顺序组织的摘要和引用关系；只有在既定边界要求时才保留受限原始摘录或 Artifact 引用，不把所有正文再次拼入最终 Writer 输入。

如果 master 的实际 `merge_chapters()` 是确定性章节拼接，则优先保留该实现；只有经过真实源码核对并确认本项目需要时，才增加额外最终 LLM 合并调用。不能为了“看起来更智能”额外引入 master 没有的 Writer 层。

### 4. 章节状态和运行时展示分层

`ChapterState` 是 Python 内部研究状态，不直接成为 Java Ledger 或前端 JSON。现有 Rich Event 继续由 Python 领域事件驱动，并通过后端拥有的 presentation mapper 投影。若章节级进度具有明确产品价值，可新增版本化的 DeepSearch presentation kind，至少包含章节 ID/标题、阶段、受控计数、摘要状态和安全错误分类；不输出原始章节正文或动态内部对象。

Live 与 Replay 仍复用同一份已经持久化的 Runtime Event presentation。章节事件必须遵守“先持久化后发布”；不为章节内部临时 token 流建立新的非耐久公开协议，除非设计和验收明确证明其必要性。

### 5. 失败、取消和部分交付

- 一个章节失败时，其他章节在预算和取消边界允许时继续运行；失败章节保留受控失败状态，不能把其他章节材料清空。
- 章节摘要失败但本章已有来源时，保留本章来源材料和失败限制；最终可基于成功章节摘要和可交付来源形成受控部分结果。
- 最终合并失败但已有章节摘要/来源时，沿用现有 `terminal_partial` 和来源材料 Artifact 降级，不伪造完整报告。
- 所有章节均无可用来源时，沿用现有无来源失败终态。
- 收到取消后，停止尚未开始的章节和后续合并，保留已提交事实并返回既有取消语义。

### 6. 允许减法，但不越过运行时和安全边界

实现过程中可删除旧单主链中与章节流程重复的全局材料拼接、无效中间对象、重复 Prompt 或仅为旧流程服务的方法。删除前必须通过全仓搜索确认没有历史 Replay、Java 合同、Report/Image 共用能力或测试依赖；历史事件兼容投影必须保留。减法的依据是职责收口和 master 对齐，不是为了缩短代码而删除来源、Artifact、错误事实或安全校验。

### 7. 验证以“Writer 收到什么”为核心证据

测试和真实验收必须记录最终合并/Writer 的实际输入，证明它主要接收章节摘要及来源关系，而不是全部原始正文。还要验证：章节并发确实发生；章节 query、来源和摘要可追溯；一个章节失败不会清空其他结果；Writer/合并失败仍能交付可读来源材料；Rich Event、Artifact、Live 和 Replay 不泄露受限内部字段。

## Risks / Trade-offs

- [章节摘要可能丢失原始正文细节] → 摘要 Prompt 必须保留关键事实、来源链接和限制；Artifact 继续保存受控研究材料，必要时保留来源引用和按需读取入口。
- [章节规划模型可能生成重复或空章节] → 复用 master 的解析、回退、规范化和去重逻辑；对空结果回退到原始任务，限制章节数量和 query 数量。
- [章节并发会增加模型和搜索资源消耗] → 沿用本项目研究深度预算、搜索/抓取并发上限、单章节和总执行超时；不把并发上限交给外部请求任意控制。
- [章节失败会造成报告覆盖不完整] → 在章节状态和最终限制中明确记录失败；成功章节继续交付，最终结果使用 completed/partial 语义，不把部分结果伪装成全量完成。
- [master 异步代码不能直接复用本项目同步线程模型] → 优先复制行为、Prompt 和数据边界；只在执行模型确实不兼容时做薄适配，并以并发和顺序测试证明等价。
- [新增章节展示可能破坏历史 Replay] → 保持旧 presentation mapper 分支，新增版本化 kind 只用于新事实；未知版本安全降级。
- [过度减法误删现有安全或交付逻辑] → 先做全仓调用审计，再删除；以 Python、Java、前端和真实 Runtime 回归作为门槛。

## Migration Plan

1. 对照 master 逐文件建立迁移清单，确认章节数据、Prompt、搜索组件和错误/取消行为的真实差异；冻结当前 Rich Tool、Artifact、Ledger、Live/Replay 回归基线。
2. 在 Python 内以 master 章节结构和 Prompt 为核心接入章节规划、章节状态、章节并发搜索、章节摘要和可选反思补搜；保留现有 Provider、抓取安全和 Artifact 适配。
3. 将最终交付改为章节摘要/引用合并，删除或合并不再需要的全局原始材料处理代码；保留来源事实和失败降级。
4. 按需要增加受控 DeepSearch presentation 和 Java/前端 mapper 适配，确保先持久化后发布、Live/Replay 语义一致。
5. 执行 Python 定向与全量回归、Java Rich Tool/Replay 回归、前端相关回归，并检查公开投影安全字段。
6. 用短小真实研究任务验证搜索、章节并发、章节摘要、最终交付、Artifact、Live、History Replay 及章节/Writer 失败降级；用户验收后再决定提交、推送和归档。

回滚时恢复本次变更涉及的 Python DeepSearch、presentation/Java mapper 和前端适配；不修改或删除历史 Artifact、Ledger 事实和旧 Replay 兼容分支。

## Open Questions

- master 的章节摘要是否在本项目中直接作为最终 Artifact 正文，还是先保留一个轻量确定性章节合并层，需要在实现前用真实 Prompt 和输出样本确认。
- 章节级进度是否需要新增 Rich presentation kind，还是现有 `search_results`/`fetch_results`/`completed` 投影已经足够；以真实前端产品价值和 Replay 事实为准，不预先增加事件。
- 本项目当前 `researchDepth` 的预算如何映射到 master 的章节数量、每章 query 数和章节反思次数，需要在对照 master 配置和现有资源上限后确定。
- 章节摘要是否需要持久化为独立 Artifact 目前不预设；只有当交付、回放或后续 Report handoff 有明确需求时才增加。
