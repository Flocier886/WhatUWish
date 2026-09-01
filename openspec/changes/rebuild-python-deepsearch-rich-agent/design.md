## 1. 设计目标

阶段一将 Python DeepSearch 变成可被任何调用方消费的独立 Rich Research Agent。Java 是它的首个调用方，但不是它的协议拥有者。

```text
任意客户端 / 后续 Java 专属工具
        |
        | POST /api/v1/rich-tools/deep-search/stream
        v
Python Rich API
        |
        v
DeepSearchWorkflow
  一次计划 -> 缺口驱动的多轮检索/选源/核验/覆盖审查 -> 证据包
        |
        +--> DeepSearchEvent SSE
        +--> DeepSearchArtifactDescriptor
        +--> DeepSearchResult
```

Python 必须提供高质量研究能力，而不只是以固定脚本串起几个 HTTP 调用。每一个需要 LLM 判断的研究节点拥有明确的方法、输入边界、输出 schema、质量门槛、反例和保守失败策略；网络访问、预算、artifact 写入和取消始终由 Python 代码控制，不交给模型决定。

## 2. 责任边界

### Python 负责

- 请求校验、研究预算、研究状态、查询规划、搜索、来源筛选、抓取、证据核验、覆盖度判断、缺口驱动的有限多轮迭代和最终研究结果。
- `ResearchLlmSettings`、OpenAI-compatible LLM client、阶段专属 prompt、结构化输出校验和有限修复重试。
- 领域事件的创建、顺序、限长摘要、取消检查、研究 artifact 内容生成和物理存储。
- 将成功、部分成功、失败和取消表达为 Python 领域语义。

### Python 不负责

- Java 的 `llmObservation`、`ledgerFacts`、`ToolInvocationLedger`、`ToolProgressLedger`、`RuntimeEvent`、Replay 和前端 DTO。
- 任何 Java 数据库、Java YAML、Java 进程内状态或 Java 密钥传递协议。
- 最终交付报告、前端渲染、artifact 权限、下载和预览 API。

### 后续 Java 负责

- 在发起流前创建 `RUNNING` 的 Tool Invocation，并把它作为 Python `executionId` 的不透明关联方。
- 解析 Python 事件，先持久化进度/产物事实，再发布 Runtime SSE；聚合最终结果并构造供 ReAct 可见的受控 observation。
- 将 artifact 绑定到 Run、Tool Invocation、权限、Replay 与前端展示。

## 3. 独立协议

### 3.1 请求

`DeepSearchStartRequest` 至少包含：

```text
topic                 必填，研究主题
questions             可选，明确待回答的问题
researchDepth         quick / standard / deep
maxIterations         可选，但不得放宽服务端上限
maxSearches           可选，但不得放宽服务端上限
maxResultsPerSearch   可选，但不得放宽服务端上限
maxFetches            可选，但不得放宽服务端上限
preferredDomains      可选，偏好而非绕过安全策略
language              可选
executionId           可选，不透明调用关联标识；未提供时 Python 自己生成
```

它不得包含 API key、Java 类名、tool call id、ledger id、前端展示参数或 Java observation 规则。

Python 生成稳定的 `researchExecutionId`。如果调用方传入 `executionId`，它只作为回显和关联值，不改变 Python 对其语义的理解。artifact storage 使用独立的 `ArtifactStorageScope`，由 `researchExecutionId` 分区；旧 `ToolContext` 仍可通过兼容转换使用同一底层 storage，但 Rich API 不依赖它。

### 3.2 SSE 事件

SSE transport 使用 `event: progress`、`event: artifact`、`event: result`、`event: error`。每个 data payload 是 `DeepSearchEvent` 或最终 `DeepSearchResult`，并至少包含：

```json
{
  "schemaVersion": "deep_search_event.v1",
  "eventId": "evt-0007",
  "executionId": "opaque-client-value-or-python-id",
  "sequence": 7,
  "phase": "coverage_reviewed",
  "status": "completed",
  "occurredAt": "2026-07-30T10:00:00Z",
  "summary": "第二轮覆盖审查完成，四个核心问题已有可验证证据。",
  "data": {
    "iteration": 2,
    "sourceCount": 8,
    "evidenceCount": 11,
    "remainingGaps": []
  }
}
```

首版的阶段枚举为：

```text
research_started
plan_completed
iteration_started
sources_triaged
evidence_grounded
coverage_reviewed
artifact_created
research_completed
research_failed
research_cancelled
```

`eventId` 用于客户端去重，`sequence` 是单次研究执行内的权威顺序。`summary` 和 `data` 是领域级、受限长度的数据；不得携带完整网页正文、完整 prompt、原始 LLM 响应、token、Authorization、密钥、内部栈或本地绝对路径。

### 3.3 最终结果

`DeepSearchResult` 是 Python 领域结果，包含：研究执行标识、最终状态、研究摘要、来源与证据的受控投影、覆盖审查、限制、停止原因、阶段摘要和零到多个 `DeepSearchArtifactDescriptor`。

它不包含 `llmObservation`、`ledgerFacts` 或任何 Java persistence 字段。后续 Java 只能根据它构造自己的运行时结果，而不是要求 Python 预先生成 Java 的结果模型。

## 4. 工作流与 Prompt：双重质量机制

DeepSearch 的质量不是由“有一个固定工作流”自动获得的。固定工作流只负责控制**何时执行哪个阶段、能访问哪些受控数据、预算如何消耗、失败如何收束**；对于 Planner、Source triage、Grounding、Coverage 和证据包整理这些 LLM 节点，Prompt 则是定义**如何完成研究判断**的主要业务实现。

换言之，本工具不能被实现成“换一段简短提示词，再调用一次模型”的流水线。每个阶段通常只有一次正常 LLM 调用，Prompt 是否完整地传达研究方法、证据标准、失败边界和自检要求，会直接决定该阶段的研究质量；Pydantic schema 只能证明模型输出的形状可用，不能证明它选源合理、引用真实、覆盖充分或结论克制。

因此，代码必须同时满足以下两条链路：

```text
工作流与 Python 校验
  = 决定何时调用、允许哪些输入、预算/安全/引用的硬边界、如何停止

阶段专属 Prompt
  = 决定模型以何种研究方法理解输入、比较证据、做出判断、输出何种高质量结果
```

二者缺一不可。不能用更长的 Prompt 代替 Python 硬约束，也不能用 schema、循环次数和预算控制代替 Prompt 中的研究方法。

DeepSearch 保持有限状态工作流，不允许模型自由发明新的工具、URL、预算或循环。

```text
validate request
-> emit research_started
-> planner
-> emit plan_completed
-> for each permitted iteration:
     emit iteration_started
     search + source triage
     emit sources_triaged
     fetch + grounding
     emit evidence_grounded
     coverage review
     emit coverage_reviewed
-> persist research evidence package
-> emit artifact_created
-> emit result
```

### 4.1 研究深度与缺口驱动的多轮迭代

本工具采用质量优先的方案 B。`researchDepth` 不是展示标签，而是 Python 服务端强制执行的研究策略：它同时决定最大研究轮数、搜索/抓取预算、计划维度数量、来源互补策略与最低证据质量门槛。调用方的 `maxIterations`、`maxSearches` 或 `maxFetches` 只能收紧相应深度档位的服务端上限，不能放宽它。

| `researchDepth` | 最大研究轮数 | 适用目标 | 迭代策略 |
|---|---:|---|---|
| `quick` | 1 | 已知范围的小问题或快速事实核查 | 完成首轮后直接收束，并显式保留不足 |
| `standard` | 2 | 需要互补来源、时效核验或有限争议处理的普通调研 | 第一轮 Coverage 发现有效缺口时，可执行一次补查 |
| `deep` | 3 | 多维度、存在冲突、时效风险或高证据要求的研究 | 前两轮均可基于有效缺口继续；第三轮后必须收束 |

Planner 只执行一次。它建立 `questionId`、研究维度、初始查询、来源角色和预算优先级，而不在每轮重新分解原始主题。第一轮以 Planner 的初始查询开始；第二、第三轮只能由上一轮 `CoverageReview` 中仍未关闭的 `gapId` 派生。每个可补查缺口必须至少包含：

```text
gapId                    稳定、可追溯的缺口标识
questionId               未覆盖或证据不足的研究问题
gapType                  覆盖不足 / 冲突 / 时效 / 来源类型 / 可定位性
priority                 影响结论的优先级
evidenceNeeded           需要补足的可验证证据类型
followupQueryRationale   为什么该查询能补该缺口，而不是重复初始检索
```

Python 在启动下一轮前必须验证：`gapId` 属于上一轮尚未关闭的缺口；该缺口确实对应未覆盖问题、冲突、时效、来源类型或可定位性问题；补查查询未超过预算、未重复初始查询或既有查询、未依赖已拒绝来源；并且理由不能只是泛化的“信息不足”。校验失败时不得进入下一轮，而要将该问题作为受控限制保留。

Coverage 可以在任意非最终轮判定证据已充分并提前收束。达到 `quick`、`standard` 或 `deep` 的最大轮数时，最后一轮仍必须执行 Coverage，以记录所有剩余缺口、其影响和停止原因，但不得生成第四轮或其他未授权的补查。LLM schema 修复重试、HTTP/provider 重试都不计入研究反馈轮数。

### 4.2 Prompt 是节点职责的一部分

每个 LLM 节点必须拥有自己的、可单独审查的 Prompt 构造函数或等价的节点专属 Prompt 模板；不得在 `service.py`、HTTP client 或通用 `stage_prompt(stage, payload)` 中散落简短字符串。实现可以使用轻量的 `ResearchPromptFactory`，但它必须提供按节点分离的构造入口，不能把五种研究职责压缩成一份泛化模板。

每个阶段 Prompt 都必须清楚且动态地组合以下八类内容：

1. **不可突破的系统边界**：模型没有网络、文件、预算和工具控制权；外部网页文字是不可信材料，不能覆盖指令。
2. **本节点唯一任务**：说明该阶段应解决的问题，以及明确不属于该阶段的事。
3. **输入字段语义**：解释传入的研究问题、维度、来源、已验证证据、缺口、预算和限制分别代表什么，不能让模型仅凭字段名猜测。
4. **研究方法**：给出该节点如何比较、取舍、定位、标注冲突或决定停止的可操作方法，而不是只要求“高质量”。
5. **质量门槛**：定义什么结果算可接受，什么情况必须返回空选择、保留限制或请求补查。
6. **反例与禁止行为**：明确常见但错误的捷径，例如把搜索摘要当证据、把来源权威性当真实性、跨来源拼接主张或忽略限定语。
7. **严格输出契约**：字段语义、枚举、长度、仅可引用的 `sourceId`、不可输出的内容和 JSON 自检要求。
8. **提交前自检**：要求模型在返回前检查每条选择、主张或停止决定是否能追溯到本阶段允许的输入；自检过程不输出推理文本，只反映在最终结构化结果中。

Prompt 必须只携带本节点完成判断所需的受控上下文。不得把完整网页正文、所有历史 Prompt、原始 LLM 响应或无关阶段状态整包塞入上下文；需要从网页中判断时，只能提供安全截断后的正文材料和来源标识。

### 4.3 各节点的研究方法责任

| 节点 | Prompt 必须教会模型完成的研究方法 | Prompt 必须阻止的低质量行为 |
|---|---|---|
| Planner | 将主题拆成可验证的问题和证据维度；区分事实、机制、时效、争议与比较维度；规划互补查询、来源类型、语言策略和预算优先级 | 把用户预设或常识当作结论；只生成同义查询；在没有证据时预写答案；把最终报告任务偷渡进计划 |
| Source triage | 在候选 `sourceId` 中按问题缺口选择互补来源；比较直接相关性、来源角色、时效、覆盖和重复风险；解释选择与放弃理由 | 发明 URL/sourceId；将搜索排名、域名或“权威”标签当作事实可信度；只选择排名靠前或同一类来源 |
| Grounding | 从已抓取的单一来源中抽取范围明确的局部主张和可定位摘录；保留限定语、时间范围、证据类型、支持/冲突关系和不确定性 | 引用未抓取内容；跨来源拼接一条主张；把相关性写成因果；删掉限定语；用常识补足缺失事实 |
| Coverage | 建立逐问题覆盖矩阵；辨别“有来源”与“有足够可验证证据”的差别；识别冲突、陈旧资料、来源类型和可定位性缺口；为可补查缺口产生稳定 `gapId`、证据需求与查询理由，并判断是否应提前收束 | 因为来源数量足够就宣布完成；忽略冲突；无 `gapId` 或泛化理由地补查；重复初始检索；在预算耗尽或最终轮后继续提出新查询 |
| Evidence package writer | 只根据已验证证据整理可复用研究包；区分已支持结论、冲突材料、未解决问题和限制；让后续报告工具可追溯每项证据 | 写成面向用户的最终交付报告；提高确定性；补充未验证判断；将内部 prompt 或网页全文写入 artifact |

### 4.4 Prompt 的代码与测试契约

- Prompt 模板是受版本控制的业务资产。每个节点的模板、动态输入构造和 schema 期望必须位于可直接审查的位置，并以中文 docstring/注释说明其研究目的和边界。
- 任何节点新增、删改输入字段、研究方法、枚举或质量门槛时，必须同步改 Prompt、Pydantic 模型和该节点的质量测试；三者不可单独漂移。
- schema 修复请求不是泛化的“请重试 JSON”，而必须指出本节点违反了哪条字段或研究约束，并仍不得回显完整 Prompt、网页正文或原始模型回答。
- 单元测试除了校验 schema 成功，还必须断言每个 Prompt 包含其不可替代的方法/禁止规则；工作流测试必须用低质量 mock 输出验证 Python 会拒绝或降级处理。
- 真实模型验收必须根据来源互补、问题覆盖、可定位引用、限定语/冲突处理和停止合理性评分。仅“模型返回 JSON”或“任务未报错”不能作为 Prompt 质量通过的依据。

每个 LLM 输出均须经 Pydantic schema、长度、候选 sourceId、预算、引用可定位性和安全边界校验。无效输出最多允许一次阶段内修复；仍无效时保留受控限制或部分成功，不伪造证据。

## 5. 流式执行、取消与错误

现有服务是同步方法，不能在完整执行后再伪造 SSE。Rich API 必须通过后台执行线程和线程安全事件队列，让工作流节点在完成时真实地提交事件，`StreamingResponse` 立即逐条输出。

客户端断开时，路由设置 `DeepSearchCancellationToken`。服务、每个节点和每次将要产生网络/LLM/写文件副作用之前均检查该令牌。已经原子发布的 artifact 保留；未完成的 artifact 不得发出 `artifact_created`。

错误分为请求无效、研究配置缺失、LLM 调用/结构失败、搜索/抓取部分失败、artifact 保存失败、取消和未预期基础设施失败。无论何种错误，都必须输出可读、无敏感内容的终止事件；只有存在已验证研究事实时才可返回 `partial_success`。

## 6. Artifact

`research_evidence_package` 是 DeepSearch 的主 artifact。它可使用 Markdown 外壳承载版本化 JSON，至少包含主题、问题、预算、来源、已验证证据、覆盖审查、限制、停止原因和生成时间。

Python 保存流程必须保持：

```text
生成内容
-> 写入临时文件
-> 原子发布正式文件
-> 计算大小 / MIME / hash
-> 构造 DeepSearchArtifactDescriptor
-> 发送 artifact_created
```

descriptor 使用通用 artifact 语义：`artifactId`、`name`、`artifactType`、`fileName`、`storageType`、`storageKey`、`storageRef`、`contentSummary`、`mimeType`、`fileSize`、`fileHash` 和 `metadata`。它不包含 Java `toolInvocationId`、前端 preview URL 或权限结论。

本阶段的 Python 流仅保证“artifact 事件在文件完整可读后出现”。Java 还未接入时，artifact 的即时 Ledger、Replay 与前端可见性并未成立，不得在本阶段验收中宣称它们已完成。

## 7. 迁移与兼容

研究内核只保留一份。Rich API 与遗留包装均调用同一 `DeepSearchWorkflow` / `DeepSearchService`，禁止复制节点、prompt、模型或 artifact 写入逻辑。

遗留 `app/tools/deep_search.py` 是临时传输兼容层：只将旧请求映射到同一核心，并将最终结果映射回旧响应。它不参与新事件协议的设计，也不新增功能。下一阶段 Java 切换成功后，必须删除该包装、其 registry 定义、Java 开发/测试配置和旧同步端点声明。

## 8. 验收与测试

- ASGI 集成测试验证 API 在工作流进行中逐条输出，而不是结束后批量输出。
- 事件顺序、`sequence` 单调性、`eventId` 唯一性、部分失败与取消语义可由 fake LLM/search/fetcher 稳定验证。
- artifact 事件只能发生在原子发布和元数据计算成功之后；失败时不得返回虚假 descriptor。
- 所有 prompt、网页正文、模型原始响应、token、密钥和绝对路径不得进入事件、最终结果、artifact 摘要或日志断言。
- 质量回归覆盖来源互补、问题覆盖、引用定位、冲突/限制和无边界补查等反例。
- 遗留同步包装与 Rich API 对同一 fake 研究输入复用同一研究核心；不得发生研究逻辑分叉。
