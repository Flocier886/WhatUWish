## Context

`deep_search_tool` 已经通过 Java Rich Tool 接入独立 Python SSE API，但真实调用证明“存在工作流”不等于“研究质量可用”：一次显式查询在 Python 内部被标记为 `secondary_explanation`，而同一份自动策略只允许 `official_documentation` 与 `primary_source`，导致 LLM 的选源在抓取前被整体拒绝。当前查询串行、只支持 Tavily、默认 `quick` 只搜索 1 次并抓取 1 页，零证据时 Coverage 又被跳过，最终只能产出空证据包。

本次只重铸 Python 研究能力。Java 已完成 `DeepSearchTool -> Python SSE` 的专属对接，普通工具适配器、普通 Replay projector、Ledger 与前端不在本变更修改范围。Python 的事件继续是独立领域协议；后续 Java 只会将其持久化、投影和发布。

## Goals / Non-Goals

**Goals:**

- 让显式查询、自动计划、候选来源、抓取、证据和覆盖复查形成一致的受预算工作流。
- 在一轮内通过多个互补查询并发获得足量候选；在多轮中通过明确缺口补查，而不是重复初始查询。
- 允许配置多个搜索 Provider，并将其候选规范化、去重、保留来源出处后交给同一套选源与证据规则。
- 引入默认关闭的可选 Jina Reader 正文提取，并始终保留现有 `SafeWebFetcher` 的 URL 校验与直连抓取回退。
- 为每个 LLM 节点提供可审计的、场景专属的中文 Prompt 方法，Prompt 与 Python 验证共同决定质量。
- 将阶段事件表达为追加的运行事实，供后续“先持久化再 SSE”和完整 Replay 直接消费。

**Non-Goals:**

- 不引入 LangChain、LangGraph 或允许模型自行调用工具的自由 Agent 循环。
- 不把 Python 内部 prompt、原始模型响应、网页全文或 token 明细写入 Java Ledger、SSE 或 artifact 元数据。
- 不修改 `DefaultToolRunner`、`PythonToolAdapter`、`DefaultToolReplayProjector`，不新增 Java Progress Ledger、专属 Replay projector 或前端 renderer。
- 不强制用户配置第二个搜索 Provider 或 Jina Reader；只配置 Tavily 时必须继续可运行。
- 不把 DeepSearch 的证据包误升级成最终报告交付工具。

## Decisions

### 1. 搜索与抓取拆为两个可组合的 Provider 层

搜索 Provider 输出统一 `SearchHit`，只给出候选 URL、标题、摘要、上游名称、排名和可选日期。新 `SearchProviderSet` 接受配置顺序中的多个 Provider，对同一查询并发调用已启用 Provider；每个 Provider 独立失败仅写入受控限制，不取消其他 Provider 的结果。聚合器先按规范化 URL 去重，再按“配置优先级、该 Provider 排名、标题/摘要完整度、URL 字典序”稳定排序，并记录该 URL 曾出现的 Provider 集合。

选择此方案而不是“在 DeepSearch 中对每个 Provider 写 if/else”，因为搜索上游将持续变化，而证据工作流不应感知 Tavily、Exa、Brave 等响应差异。首版实现 Tavily adapter 与组合层；未实现的 Provider 必须在配置加载时给出明确错误，不能静默伪装成功。

抓取层不属于搜索层。`ContentFetcher` 负责先复用 `SafeWebFetcher` 的公开地址与 SSRF 防护，再按配置选择：直接 HTTP，或 Reader 优先。Jina Reader 仅是 `https://r.jina.ai/<validated-url>` 的外部正文提取服务，不能绕过 URL 验证；Reader 超时、拒绝、非文本或提取正文过短时，必须回退安全直连抓取。它不需要把 Jina 当成搜索引擎，也不需要在本地保存 Reader 原始响应。

### 2. 以受控并发替代串行检索

一次研究迭代中的 `PlannedQuery` 按有效搜索预算截断后，由有界 `ThreadPoolExecutor` 并发执行。并发上限来自 `research-runtime.search-concurrency`，默认 5，并被查询数量和总预算收紧。主线程在所有 future 完成后按原计划索引稳定合并结果，因此网络完成先后不影响来源 ID、artifact 或测试结果。

预算在提交副作用前预留，而不是在工作线程结束后递增，避免并发超发。每个查询只消耗一次搜索配额，即使配置了多个 Provider；Provider 扇出属于这一查询内部的检索策略。抓取同样采用独立有界并发，且先预留 `maxFetches`，因此不会因为并发结果回收顺序突破预算。

替代方案是继续串行以换取更简单的计数，但它会将多查询计划退化为高延迟单链路，不能达到本任务要求的来源饱和度。

### 3. 调整产品预算，而不是无限循环

研究深度仍定义为有限轮次：`quick=1`、`standard=2`、`deep=3`。默认预算调整为：

| 深度 | 最大搜索查询 | 每查询候选 | 最大抓取 | 目的 |
| --- | ---: | ---: | ---: | --- |
| quick | 3 | 5 | 3 | 快速问题也至少有机会比较多个来源 |
| standard | 6 | 6 | 5 | 支撑普通多来源调研与一次补查 |
| deep | 10 | 8 | 8 | 支撑未来报告工具使用更丰富的证据包 |

运行时硬上限相应提高到搜索 12、每查询候选 12、抓取 10、研究 LLM 调用 24、研究迭代 3。调用方传入参数仍只能取“调用值与深度默认值、服务端上限”的较小值，不能绕过服务端策略。LLM 输出上下文仍按 `max_context_chars` 截断；提高材料数量不等于把所有网页全文交给模型。

### 4. 显式查询是研究输入，不是无策略捷径

显式 `queries` 时 Python 不再调用 Planner LLM 重新改写用户查询，但仍构造完整 `ResearchPlan`。每个问题的通用策略允许所有受支持来源意图，显式查询标为“混合检索用途”并由选源节点根据候选实际用途填入 `expectedEvidenceTypes`。校验规则只要求“被选择的证据类型属于该问题策略允许集合”，不再把显式查询自己的临时来源标签当成拒绝原因。

自动计划仍由 Planner 一次性生成互补查询，并受相同策略约束。这样保留用户明确限定“最多 1 次搜索”的控制，同时避免同一查询在进入抓取前自相矛盾。

### 5. 零证据也必须进入受控复查和恢复

Coverage 不再因 `evidence=[]` 直接跳过。新增零证据恢复分支，输入包括候选数、被拒绝选源数、抓取失败分类、已尝试查询、剩余预算和问题策略。它可以产生两类受控结果：

- `supplement_search`：仅在剩余轮次、搜索和抓取预算均存在时，为明确故障类别生成一个不重复的补查查询，例如补官方来源、换语言或换来源类型；
- `finish`：没有可靠恢复动作时保留具体限制，如“候选均不满足来源策略”或“所有可公开 URL 抓取失败”。

选源 LLM 返回空集不再必然终止。Python 在仍有抓取预算且候选存在时，按稳定的质量启发式选择受限数量的后备候选，并明确记录“模型未选源，使用受控后备抓取”；后备候选仍需经过同样的 URL 安全与 quote 验证，不能直接成为 evidence。

### 6. 事件是追加事实，不是页面状态

保留既有 `research_started`、`plan_completed`、`iteration_started`、`artifact_created` 与终态事件，并增加以下精确 phase：

```text
search_started / search_completed
source_selection_completed
fetch_started / fetch_completed
evidence_verified
coverage_reviewed
```

旧 `sources_triaged` 与 `evidence_grounded` 不再承载混合语义。事件中的 `data` 只包含迭代号、查询/Provider 计数、候选/选择/抓取/证据数量、失败类别、后备策略标记和受限摘要；不包含 URL 之外的正文、prompt、模型原文、密钥或本地绝对路径。每次 `started` 与 `completed` 都是独立事实，未来 Replay 可以完整保留，Live UI 可以自行投影为最终状态。

### 7. Prompt 是各 LLM 节点的业务实现

`ResearchPromptFactory` 保持按节点分开的构造入口，不接受“通用 stage 字符串模板”。每份 prompt 都明确包含：

1. 不可突破的系统边界和外部网页不可信规则；
2. 本节点唯一职责，以及明确不做什么；
3. 输入字段的业务语义与数据可信度；
4. 本节点的研究方法和判断顺序；
5. 质量门槛、常见反例和保守失败策略；
6. JSON schema、字段约束与提交前自检。

本次针对 Planner、选源、证据归因、常规 Coverage、零证据恢复、研究证据包写作分别编写完整 Prompt。动态事实继续作为 JSON payload 传入，不能与不可覆盖的系统方法混写进 prompt。`ResearchStageRunner` 的 schema 修复提示必须指出具体字段违规，并且不回显完整网页、完整 prompt 或原始模型输出。

## Risks / Trade-offs

## 真实运行韧性补充决策（2026-07-30）

### 8. 并发不等于预算竞争，计划必须显式覆盖每个问题

同轮 query 并发仅影响网络执行时间；搜索预算在提交 worker 前一次性预留，因此不存在由完成先后造成的“抢到搜索次数”。但如果 Planner 输出的 `questionIndexes` 没有覆盖全部问题，或选源/抓取只集中于少数问题，系统仍会出现事实上的覆盖偏向。

Python 因此必须校验初始计划中所有问题均至少被一条 query 引用。当总 query 数少于问题数时，允许一条语义相关的 query 承担多个问题，但不允许任何问题静默缺席。问题是否得到可靠答案仍由后续 verified evidence 和 Coverage 判断，计划覆盖不等同于证据覆盖。

### 9. 主选抓取全失败时的受控候补抓取

现有“模型返回空 `selectedSources`”的候补策略不足以处理真实运行中“模型选出少量来源，但全部抓取超时”的情况。若本轮主选来源全部抓取失败、仍有 `maxFetches` 预算且同批候选中存在合法未尝试来源，Python 应以稳定排序选择有限候补并再次执行相同的安全抓取链路。

候补不得绕过域偏好、URL 安全、去重、预算、正文提取和 quote 验证；主选失败事实必须保留。该恢复仅针对可恢复的抓取断链，不代替模型正常选源，也不自行形成 evidence。

### 10. 完成状态必须由逐题事实约束

Coverage 模型的自然语言 `finish` 只表示“不再建议补查”，不代表所有问题已充分覆盖。Python 应根据 verified evidence 的 `questionIndexes` 计算每题事实快照：没有任何已核验证据的问题不得为 `covered`，并且必须出现在未覆盖问题集合中。最终 `completed` 仅在每个问题均为 `covered` 时允许；有可靠证据但仍存在未覆盖问题时必须为 `partial_success`。

- [更多搜索、抓取与 LLM 调用增加延迟和 API 消耗] → 用深度档位、服务端硬上限、有界并发和提前充分性收束控制，而不是重新降回单页检索。
- [多 Provider 出现重复或排序波动] → 统一 URL 规范化、稳定聚合顺序和测试固定排序；Provider 名称只作来源线索。
- [Jina Reader 可能不可用或对目标站点提取不佳] → Reader 默认关闭，失败/短正文立即回退既有 `SafeWebFetcher`，不把 Reader 成功当作来源真实性证明。
- [后备抓取可能引入较弱候选] → 后备仅解决“模型空选导致零抓取”，仍受公开 URL、预算、域名多样性、quote 定位和最终 Coverage 限制约束。
- [更长 Prompt 增加上下文负担] → 固定方法文本只服务一个节点；动态 payload 限长；不把网页全文、历史 raw response 或无关状态拼入模型输入。
- [事件 phase 扩展影响未来消费者] → 事件仍使用版本化 Python 独立协议，语义只追加不覆写；本阶段 Java 仅做容错接收，后续再按事实表正式持久化和投影。

## Migration Plan

1. 先加入聚合 Provider、抓取策略、预算与新事件模型的单元测试和配置校验。
2. 将现有单 Provider 读取迁移为 `web-search.providers` 列表，同时兼容旧 `web-search` 单 Provider 配置；本地只配置 Tavily 的用户无需改密钥。
3. 将旧粗粒度事件替换为精确事件，保留结果模型和 SSE transport；Java 客户端继续忽略未知 progress phase，因此部署不需要 Java 同步改动。
4. 在 mock 回归后执行一次真实 Tavily/研究模型验收，检查至少出现搜索、选源、抓取、证据或明确的受控恢复事实。
5. 回滚时保留新配置的兼容读取，切回单 Provider 直连 fetch；不迁移或删除已有 artifact。

## Open Questions

- 第二个正式搜索 Provider 先接 Exa、Brave、Serper 还是 Bing，取决于后续可用凭证；本次只交付可扩展组合层与 Tavily 实现，不虚构未配置的外部服务。
- Jina Reader 是否需要独立 API key 取决于实际服务套餐；配置模型预留可选认证头，但默认不填写也可通过直连抓取完成研究。
- 后续 Java Progress Ledger 采用单条 append-only 表还是按 `ToolInvocationLedger` 的子表持久化，由下一阶段的完整 Replay 设计决定，不在本次抢先确定。
