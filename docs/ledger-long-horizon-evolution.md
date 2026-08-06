# Ledger 长周期演进档案

更新时间：2026-07-22

## 文档定位

本文只记录 Ledger 在**当前正式化版本完成之后**、且必须等待前端、业务工具、Skill、真实产品场景与使用规模成熟后，才值得启动的较大演进方向。

它不是当前 Sprint 的任务清单，也不是零散补丁待办。除非出现对应的产品前提，不应为了“提前完整”而在当前 Ledger 分支中实现这些能力。

当前版本仍需完成的 Memory 正式化和回放正式化，不属于本文范围；下一版本的前端与数据同步展示，也不属于本文范围。

## 当前版本完成后的基础状态

本轮 Ledger 优化完成后，应以以下能力作为后续演进基础：

- Session、Run、LLM invocation、Tool invocation、Artifact 的事实账本职责清晰。
- LLM/tool 完整 request/response payload 独立持久化；摘要只用于预览、列表和上下文预算。
- Artifact 只代表可复用、可寻址的真实产物；文件当前保存于本地 artifact storage。
- 当前 run 使用 `AgentContext` 工作记忆；Redis 保存短期会话问答；Ledger 可作为跨 run 历史记忆来源。
- 当前阶段将补齐 session memory 与历史回放的正式读取、关联和投影能力。

后续大型演进必须建立在这些基础稳定且经过真实业务使用验证之后。

## 启动原则

只有同时满足下列条件时，才应为 Ledger 启动新的长周期大版本：

1. 已有前端运行过程展示、历史会话展示和真实数据同步链路。
2. 已接入多种业务工具或 rich tool，且确实出现不同类型结果的展示、检索或回放需求。
3. 已有持续使用的用户、项目或任务场景，能够验证“哪些信息值得跨会话长期复用”。
4. 当前本地存储、单机查询或简单 session memory 已实际成为容量、可靠性、权限或体验瓶颈。

不应因为单个测试失败、单个文件类型、单条查询不便而开启这些大项；优先在对应业务模块做小范围修复。

---

## 一、长期语义记忆与 Memory RAG

### 目标

建立独立于 Ledger 的长期记忆系统，用于保存经过筛选和治理后、可跨 session 复用的稳定知识，而不是把全部历史账本或聊天记录直接送入向量库。

### 预期能力

- 用户偏好：语言、回答风格、默认工具偏好、明确约束。
- 项目记忆：架构约定、领域规则、重要技术决策、稳定环境信息。
- 任务记忆：长期任务目标、已完成阶段、未解决阻塞、可延续的行动计划。
- 已确认事实与失败经验：带来源、置信度、确认状态、版本和失效规则。
- 按 `user/project/agent/task/session` 等作用域隔离和检索。
- 当前任务进入时根据精确过滤、关键词和语义相关性召回，再由 Context Assembler 做预算化注入。

### 与现有 RAG 的关系

现有 RAG 能力可复用 embedding、向量检索、metadata filter 和混合检索能力，但只能承担“召回”这一环。

建议未来的结构为：

```text
Ledger / 用户确认 / 业务系统事件
        ↓
Memory Curator（筛选、确认、更新、冲突处理）
        ↓
长期记忆主存储（权威事实与治理元数据）
        ↓
独立 Memory RAG collection / namespace（可选检索索引）
        ↓
Memory Retriever + Context Assembler
        ↓
LLM prompt
```

必须与普通业务知识库、用户上传文档、artifact 内容索引隔离，例如：

```text
knowledge_base      普通业务知识与文档 RAG
agent_memory        用户偏好、项目约定、任务结论和经验
artifact_knowledge  经明确批准后才索引的文件内容
```

### 不应做的事

- 不把所有 `llm_invocation_ledger`、`tool_invocation_ledger` 全量向量化。
- 不把 Redis 短期对话缓存误当作长期记忆主库。
- 不自动将所有 artifact 文件正文写入长期记忆或 RAG。
- 不让向量检索结果取代精确作用域、权限和最新版本判断。

### 启动触发条件

- 出现稳定的跨会话用户偏好或跨 run 项目协作场景。
- 已有足够真实任务，能够定义“何时写入、何时更新、何时废弃”规则。
- 普通 session history 已无法满足跨任务复用需求。

---

## 二、Artifact 对象存储、生命周期与文件服务

### 目标

将当前本地 artifact storage 升级为可部署、可扩容、可审计的对象存储与文件服务体系。

### 预期能力

- 本地存储到 OSS / S3 / MinIO 等对象存储的 `ArtifactStorageGateway` 实现切换。
- 稳定 object key、内容 hash、幂等上传、断点/重试、迁移与回滚。
- 受控下载与预览：短期签名 URL、鉴权、可见性、用户/项目/会话权限。
- 文件生命周期：保留期、空间配额、归档、清理、恢复、失败重试与备份。
- 物理文件状态与 `artifact_ledger.deleted`、查询、memory、replay 的一致性治理。
- PDF、图片、Office、表格、音视频等文件的类型化预览、解析与按需读取。

### 启动触发条件

- 多实例部署、容器部署、跨机器访问或本地磁盘容量已成为问题。
- 前端正式需要下载、预览、分享、权限控制和稳定 URL。
- artifact 数量、文件尺寸或保存周期已产生明确运维成本。

### 关联文档

artifact 当前运行时链路与近期收口项记录在：

- `docs/ledger-artifact-follow-up.md`

本文只记录其长期存储与治理升级，不重复列出当前测试或短期接入任务。

---

## 三、Rich Tool 强类型输出与专业回放投影

### 目标

当未来接入真正有独立业务展示语义的工具后，为其建立稳定的结构化结果、持久化读取与回放投影，而不是让前端或 LLM 从任意 JSON / 文本猜测含义。

### 可能的工具类型

- 深度搜索：查询链、来源文档、阶段性进度、引用。
- 数据分析：数据集、图表、表格、指标与解释。
- 报告生成：章节、格式、交付文件、预览。
- 代码执行：代码单元、标准输出、错误、生成文件。
- 图像/多模态：输入素材、生成参数、图片与预览。
- 复杂业务 Skill：领域步骤、关键中间结果、可恢复状态。

### 预期结构

```text
工具正式结构化输出
        ↓
强类型 ToolOutput / 版本化 schema
        ↓
ToolOutputReader / Writer
        ↓
ReplayProjector（按 toolName 或 resultType 分发）
        ↓
前端统一事件与专用展示组件
```

当前普通工具仍应使用通用 tool invocation payload、`llmObservation` 和 artifact 协议；没有真实展示差异时，不要提前创建空的 rich output 表或 projector。

### 启动触发条件

- 新业务工具已经稳定，且普通 `structuredOutput` 无法满足展示、回放或二次调用。
- 前端确实需要表格、图表、报告、代码执行过程等类型专用视图。

---

## 四、生产级 Ledger 治理、容量与合规

### 目标

在真实用户、长周期运行和较大数据量下，建立账本的可运营、可查询、可删除、可保护能力。

### 预期能力

- 大表分区、冷热分层、归档库、按 session/run 的高效批量读取与索引治理。
- 原始 payload、artifact metadata、用户内容的保留期与清理策略。
- 敏感字段脱敏规则版本化；必要时加密存储与密钥轮换。
- 删除权、用户注销、项目删除、artifact 物理删除与引用失效的一致性处理。
- 多租户 / 用户 / 项目级访问控制和审计。
- 全链路关联查询、异常率、token/tool/artifact 成本统计与可观测性面板。
- 数据迁移、备份恢复、账本完整性校验与防篡改审计要求。

### 启动触发条件

- 出现多用户、多项目、权限隔离或合规要求。
- Ledger 表、完整 payload 或 artifact 体量开始影响查询和存储成本。
- 产品进入稳定部署、备份恢复和数据治理成为真实责任。

---

## 五、可复现执行与高级运行分析

### 目标

在运行质量、评估和问题定位成为核心需求后，使一次 agent run 不只能够“展示历史”，还能够在受控条件下进行分析、对比和部分复现。

### 预期能力

- 记录并治理模型版本、prompt 模板版本、tool/skill 版本、运行配置和关键依赖快照。
- 将“展示型回放”与“实际重新执行”严格区分；外部模型和工具结果不能承诺绝对可重复。
- 按 run 比较 token、耗时、成功率、工具路径、artifact 质量与失败原因。
- 建立可采样的回归评估集，支持新模型、新 prompt、新 tool 版本的行为对比。
- 对高价值或高风险 run 支持人工标注、评分与经验沉淀到长期记忆。

### 启动触发条件

- 已积累足够真实 run，需要系统性分析质量、成本和回归。
- 模型、工具、Skill 经常升级，且出现行为变化难以定位的问题。

---

## 六、Rich Tool 内部执行追踪与 Python 内部 LLM 审计

### 目标

当调研、数据分析、代码执行等 Rich Tool 在 Python 运行时内部包含多次 LLM 调用、外部 Provider 调用、阶段决策、并发与重试时，建立可关联、可审计的内部执行事实。该能力服务于故障定位、成本分析、Prompt/模型版本回归与质量评估；它默认不面向普通用户前端展示。

当前阶段只需记录用户可见的工具阶段、来源处理、artifact 与最终结果。不要为了提前完整而在 Python 侧新建第二套产品 Ledger。

### 责任边界

```text
Python Rich Tool Runtime
    - 内部 LLM、搜索、抓取、解析、重试和局部状态的执行者
    - 产生内部 trace event，并在必要时使用本地 durable outbox 保证投递
    - 不直接连接或写入 Java 的业务数据库

Java Runtime / Ledger
    - Run、Tool Invocation、Artifact 与正式内部审计事实的最终权威
    - 校验内部事件归属、幂等入库、权限、保留期、查询和诊断投影
    - 决定哪些事实进入用户级 Runtime Event / Replay

Frontend
    - 默认只消费用户可见的运行阶段、来源摘要、错误、结论和 artifact
    - 内部模型调用仅在未来受权限控制的开发诊断/运营视图中按需展示
```

### 预期关联模型

内部事实必须能关联到外层 Tool Invocation，而不是形成孤立的 Python 日志：

```text
Dialogue Run
    -> Tool Invocation (例如 research_gather_tool)
        -> Internal Span (research_plan / source_discovery / source_fetch / evidence_synthesis)
            -> Internal LLM Invocation
            -> Internal External Call
            -> Internal Decision
        -> Artifact (research_evidence_manifest)
```

建议所有内部记录至少携带：

- `sessionId`、`runId`、`requestId`、`toolInvocationId`。
- `traceId`、`spanId`、`parentSpanId`、`eventSequence` 与事件唯一 ID。
- `stage`、状态、开始/结束时间、耗时、重试次数与错误摘要。
- `visibility`：`user_visible`、`replay_visible`、`internal_diagnostic`、`sensitive_restricted`。

内部 LLM 调用应记录模型/Provider、参数、Prompt Profile 与版本、Token/成本、耗时、重试、输入输出摘要和受控的完整载荷引用；内部外部调用应记录 Provider、规范 URL 或资源标识、状态、耗时、命中数和失败原因。

“思考”不应以自由形式 Chain of Thought 作为账本目标。应记录可审计的结构化业务决策，例如查询计划、来源筛选、证据覆盖检查、报告提纲、置信度和简短理由摘要。

### 推荐实现路径

推荐采用“Python 产生 trace event，Java 统一入账”的异步/批量接入，而不是 Python 直写 Java Ledger：

```text
Python 内部执行
    -> InternalTraceRecorder
    -> 本地 durable outbox（仅为可靠投递，不是第二个业务账本）
    -> Java Internal Trace Ingestion API / 未来消息通道
    -> 归属校验 + traceEventId 幂等去重
    -> Java Ledger 持久化与受权限控制的诊断查询
```

Python 侧应通过 `ResearchExecutionContext` 或等价上下文统一传递 `runId`、`toolInvocationId`、`traceId` 与当前 Span；业务代码不应到处手写数据库或 HTTP 审计逻辑。Java 入站处理必须能处理重复投递、乱序、Python 崩溃后的补发和外层 Tool 已失败/已结束等情况。

原始 Prompt/Response 可能包含用户资料、系统策略或大文本，主表应优先保存摘要、哈希、脱敏版本和 `payloadStorageRef`，完整载荷放入受控存储并遵循加密、权限、保留期和删除策略。不得默认经 SSE、Replay 或普通前端接口下发。

### 启动触发条件

- Rich Tool 的内部模型成本、失败原因或质量差异已成为真实排障和运营问题。
- 需要比较 Prompt/模型/搜索 Provider 版本对研究或数据分析交付质量的影响。
- 现有外层 Tool Invocation、阶段事件和 artifact 无法定位内部重试、来源筛选或模型调用问题。
- 已具备稳定的 Run / Tool Invocation / Artifact 关联和用户可见回放，不会因新增内部追踪破坏当前产品协议。

### 非目标

- 不在当前调研与报告交付助手首版实现 Python 内部完整 Ledger。
- 不让 Python 直接写 Java MySQL 或复制 Java Ledger 表结构。
- 不把内部 Prompt、原始响应、Token 或自由形式推理默认展示给用户。
- 不因增加诊断追踪而改变当前 LLM observation、artifact 保存或前端 Runtime Event 的职责边界。

---

## 明确不在本文启动的内容

以下事项应按当前或下一版本计划完成，不应被误标为“很久以后再做”：

- 当前 Ledger 的 session memory 正式化、run/cycle/tool 关联与历史回放正式化。
- 当前完整 LLM/tool 原始事实持久化的测试、迁移与审核。
- 当前 artifact runtime 的已知测试收尾与必要稳定性修复。
- 下一大版本的前端、实时数据同步、基础历史展示和业务体验开发。

## 后续重新启动 Ledger 大版本时的检查顺序

1. 先确认真实产品问题和用户场景，而不是从技术清单反推需求。
2. 选择上文中一个主题作为独立 OpenSpec change，不将长期记忆、对象存储、rich tool、数据治理混在同一次改动。
3. 审核当前 Ledger、Memory、Artifact、RAG、前端事件模型的真实实现和数据规模。
4. 明确数据迁移、权限、失败回滚、历史兼容与验收数据后再实施。
