## Context

旧 Flow 使用 `RagAnswerAdvanceAdvisor` 将增强检索结果自动注入 Spring AI `ChatClient` 的 Prompt Context。该对象同时承担 Query Rewrite、PgVector 召回、ES/BM25 召回、RRF、Rerank、结果元数据记录以及旧 Prompt 注入，导致新版 ReAct Runtime 无法自然按需复用完整检索能力。

新版 Runtime 已经拥有正式普通 Tool 生命周期：`BaseTool -> DefaultToolRunner -> ToolResultPayload -> Ledger / Live SSE / Replay / ReAct observation`。它适合承接短到中等时长、无需 Rich Tool 阶段协议的知识库检索。现有知识库入库、pgvector、ES 索引同步、Query Rewriter、BM25 Retriever、Reranker 和离线评测都已具备，当前不应重新实现这些能力。

本变更只处理“把完整旧增强检索作为正式 ReAct Tool 接入”的边界。工作区存在其他未提交功能改动，本变更不得覆盖或顺手整理无关代码。

## Goals / Non-Goals

**Goals:**

- 保留既有 Query Rewrite、向量召回、BM25、RRF、Rerank 及逐级降级行为。
- 让旧 Advisor 与新 ReAct Tool 共用同一检索内核，防止两条检索逻辑分叉。
- 让 ReAct 仅在模型选择 `rag_retrieval_tool` 时消费知识库，而不是自动污染每轮上下文。
- 将最终精排结果转成有长度预算的 observation，并保留可用于诊断与回放的受控结构化结果。
- 复用普通 Tool 的生命周期与现有配置式装配，不引入 Rich Tool 复杂度。

**Non-Goals:**

- 不实现多模态 RAG、GraphRAG、知识图谱、图片召回或新的 Python RAG 服务。
- 不改造普通聊天附件上传，也不把 Artifact 正文、向量原文、ES DSL 或内部 locator 注入 Agent 上下文。
- 不新建 RAG 专属表、Artifact、Rich SSE 事件、Replay Projector 或前端专属页面。
- 不在本变更中调整已有 DeepSearch、Report、图片生成、MCP、并发工具或 Replay `dataIncomplete` 的已知边界。

## Decisions

### 1. 将增强检索从 Advisor 中抽为领域检索内核

新增一个小而明确的增强检索服务及结果对象，输入为 `query`、可选 `knowledgeTag` 与受控检索预算，输出原始 query、改写 query、各阶段命中数、最终候选、受控错误/降级信息。`RagAnswerAdvanceAdvisor` 改为调用该服务后仅进行旧 Prompt Context 注入。

理由：检索与“如何给调用者消费检索结果”是两项职责。旧 Flow 需要 Prompt Context，ReAct Tool 需要 observation；抽取后既保留旧功能，又避免复制 Query Rewrite、RRF 和 Rerank 逻辑。

替代方案：由 `RagRetrievalTool` 伪造 `ChatClientRequest` 调用 Advisor 再从 context 取结果。拒绝，因为 Tool 会反向依赖旧 Advisor 的 Prompt 语义，测试与异常边界都不自然。

### 2. 新增普通 Java Tool，而不是 Rich Tool 或 Python Tool

新增 `RagRetrievalTool implements BaseTool`，其工具类型为 `rag_retrieval`，由 `DefaultToolCollectionFactory` 按 YAML 创建。它直接调用增强检索内核并返回 `ToolResultPayload`。

理由：RAG 检索是已有 Java 基础设施内的同步能力，普通 Tool 已自动提供 invocation ledger、Live SSE、History Replay 和 model-order observation。Rich Tool 的阶段持久化、Python 协议和专属投影不会提升本期价值。

### 3. RAG Tool 对模型暴露最小参数、对系统保留完整阶段信息

工具仅接受 `query`、可选 `knowledgeTag` 和可选 `topK`，并对值进行上限、空值和标签清洗。内部固定或配置化维护 vector/BM25/rerank 候选预算，模型不接触 ES DSL、filter expression、provider 类型、索引名或 rerank 配置。

理由：模型需要表达检索意图，不需要控制底层检索基础设施；受控参数避免错误或不稳定的模型调用扩大为基础设施风险。

### 4. observation 仅展示最终可消费证据，structured output 保留受控链路摘要

`llmObservation` 包含最终结果的来源/知识标签、有限文本摘要、命中数量与资料不足提示。`structuredOutput` 记录原/改写 query、vector/BM25/RRF/rerank 数量、降级项及受控文档字段。完整文档正文、embedding、存储 locator、ES 原始响应、内部 filter 表达式均不得输出。

理由：LLM 需要可靠依据来继续推理，但将完整切片或调试内容放入 observation 会污染上下文并增加泄露风险。普通 Tool 的 Ledger/Replay 会自然记录受控输出，无需另建数据结构。

### 5. 完整链路保留逐层降级，不能因可选增强失败而丢弃可用召回

- Query Rewrite 失败或返回空：使用原 query；
- BM25 调用失败：保留 vector 结果继续融合/排序；
- Rerank 调用失败：使用 RRF 粗排结果；
- PgVector 检索失败：Tool 返回明确失败 observation，不编造知识库事实。

理由：完整增强不等于把每一个外部组件变成单点失败；旧项目已有相应能力和评测基础，新入口必须保持一致的可靠性方向。

## Risks / Trade-offs

- [旧 Advisor 内部已有可变 context 约定，抽取时可能改变现有 metadata 行为] → 保持 `qa_*` metadata 的字段名与含义，并使用 Advisor 定向回归验证旧入口仍得到相同阶段信息。
- [真实 ES 或 Reranker 环境不可用] → 单元测试覆盖 vector-only fallback、BM25 fallback 与 Rerank fallback；真实验收以可用中间件为条件，不通过降低生产预算来伪造成功。
- [检索片段过长导致 ReAct observation 膨胀] → Tool 侧执行总长度、单条摘要和最终条数预算；底层检索的候选数量与 LLM observation 数量分离。
- [模型对所有普通问题过度调用 RAG] → YAML 描述明确“仅当内部/已入库资料能帮助回答时使用”；不通过全局 Prompt 硬编码具体业务分支。
- [并发 ReAct 同时调用 RAG 与其他 Tool] → 仅返回无共享可变状态的结果对象，Tool 生命周期仍由既有 prepare/execute/merge 承接；不新增公共模块工具特判。

## Migration Plan

1. 先新增内核与 Tool，不删除旧 Advisor、旧 RAG 上传入口或评测资料。
2. 将 Advisor 改为调用内核，运行单元与离线检索定向测试，确保旧语义保持。
3. 在开发配置中注册 `rag_retrieval_tool` 并加入默认工具列表；失败时可只从默认列表移除该工具，即刻回退到原有运行时，不影响既有 Advisor 配置。
4. 进行一次真实入库数据上的 ReAct 测试，检查 Tool 生命周期、observation、Ledger、Live 和 History Replay；不新增数据库迁移，因此没有数据回滚动作。

## Open Questions

- 当前 pgvector/ES 中的真实知识库数据和标签需要在实现后先读取确认；若数据为空，应以既有 evaluation fixtures 临时入库验证，不能把“无数据命中”误判为 Tool 故障。
- 是否在本期同步将 DeepSearch 证据受控导入知识库留作后续独立版本，不纳入本变更。
