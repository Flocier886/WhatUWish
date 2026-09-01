# 增强 RAG ReAct Tool 接入交接

## 本阶段目标与边界

本阶段将旧 Flow 中已有的完整增强检索能力接入新版 ReAct Runtime，新增普通 Java Tool：`rag_retrieval_tool`。

完整检索主链保持为：

```text
Query Rewrite
  -> PgVector 向量召回
  -> ES / BM25 关键词召回
  -> RRF 粗排融合
  -> BGE Rerank 精排
  -> 受控 ReAct observation
```

这不是把旧 Advisor 自动绑到每一轮 ReAct Prompt，也不是新写一套简版向量检索。共享检索内核同时被旧 `RagAnswerAdvanceAdvisor` 和新 `RagRetrievalTool` 使用，避免两条检索实现分叉。

本阶段不改 Artifact、Rich Tool SSE、Python 服务、数据库表、RAG 入库接口或前端专属 Renderer。

## 已验证的完成事实

### 代码职责

- 新增 `EnhancedRagRetriever` 与 `EnhancedRagRetrievalResult`，位于 `domain/agent/service/rag/retrieval`。内核负责 Query Rewrite、PgVector、BM25、RRF、Rerank、标签过滤和逐层降级；它不关心旧 Flow Prompt 注入或 ReAct observation 文案。
- `RagAnswerAdvanceAdvisor` 已收缩为旧 Flow 兼容适配器：调用共享内核、延续 `qa_original_query`、`qa_rewritten_query`、`qa_vector_retrieved_documents`、`qa_keyword_retrieved_documents`、`qa_coarse_rank_documents`、`qa_rerank_documents`、`qa_rerank_scores`、`qa_retrieved_documents`，再注入旧 Prompt Context。
- 新增普通 Java `RagRetrievalTool`。模型仅能传 `query`、可选 `knowledgeTag`、可选 `topK`；不能传 ES DSL、索引、filter expression、reranker、向量表或内部 locator。
- Tool observation 仅保留最终文档的受限摘要、来源、知识标签、阶段命中数和降级标记；不输出 `chunk_id`、`storageKey`、ES 原始响应、全文或 embedding。
- `DefaultToolCollectionFactory` 已支持 `type: rag_retrieval`；它按服务端配置组装查询改写、BM25、Rerank 与候选预算，返回普通 `BaseTool`，因此自然复用既有 Tool Runner、Ledger、Live SSE、History Replay 和 ReAct observation。
- `application-dev.yml`、`application-test.yml` 均已注册并默认启用 `rag_retrieval_tool`。工具描述明确它仅面向已入库内部资料，不能替代公开最新资料调研，也不会自动注入每轮上下文。

### 降级语义

- Query Rewrite 异常或无有效文本：使用原 query，记录 `query_rewrite_fallback`。
- BM25 异常：保留向量结果，记录 `bm25_fallback`。
- Rerank 异常：使用 RRF 粗排，记录 `rerank_fallback`。
- PgVector 不可用：Tool 返回 `rag_vector_unavailable` 与“未获得可信知识库证据”的 observation，不伪造命中。
- 原 ES/BGE 实现保留“自身失败时回退、调用方继续可用”的既有契约；本阶段只增加受控 `qa_keyword_fallback` / `qa_rerank_fallback` 标记，使共享内核和 Tool 能如实记录降级，未将 HTTP 响应体、URL 或凭据暴露给模型。

### 离线验证证据

已在不下载依赖、不执行 `mvn install` 的前提下运行：

```powershell
mvn -o -pl ai-agent-station-study-app -am `
  '-DskipTests=false' `
  '-Dtest=EnhancedRagRetrieverTest,RagRetrievalToolTest,RagAnswerAdvanceAdvisorCompatibilityTest,DefaultToolCollectionFactoryTest,DefaultToolRunnerLifecycleTest' `
  '-Dsurefire.failIfNoSpecifiedTests=false' test
```

结果：**16 tests passed, 0 failures, 0 errors**。

- `EnhancedRagRetrieverTest`：5 条，覆盖完整 Query Rewrite / Vector / BM25 / RRF / Rerank 链、标签过滤、Query Rewrite/BM25/Rerank 降级、Vector 不可用、现有 BM25/BGE adapter 的 fallback marker，以及 Query Rewriter 默认模型配置。
- `RagRetrievalToolTest`：2 条，覆盖受控 observation、无命中和基础向量失败语义，验证不泄露 `chunk_id`、`storageKey`。
- `RagAnswerAdvanceAdvisorCompatibilityTest`：1 条，验证旧 `qa_*` 阶段投影和旧 Prompt Context 没有因内核抽取丢失。
- `DefaultToolCollectionFactoryTest`：3 条，包含 `rag_retrieval_tool` 的类型装配和 Tool 定义导出。
- `DefaultToolRunnerLifecycleTest`：5 条，回归普通 Tool 的开始持久化、提交后推送、结束记录、失败边界与两阶段生命周期；RAG Tool 继续走同一普通 Tool 合同。

受影响 Reactor 的离线编译此前也已通过：

```powershell
mvn -o -pl ai-agent-station-study-app -am -DskipTests compile
```

### 真实 ReAct / Live / Ledger / Replay 验收（2026-09-01）

已以本次构建的最新 jar 启动 8091 服务并完成一次真实自然语言验收。当前服务仍保持运行，供后续用户查看；本阶段没有停止用户的其他服务，也未执行 `mvn install` 或下载依赖。

- 当前 jar：`ai-agent-station-study-app/target/ai-agent-station-study-app.jar`，构建时间 `2026-09-01 03:27:53`；健康检查 `GET /actuator/health` 返回 `200`。
- 验收身份：`agentId=react-runtime`，`sessionId=rag-react-e2e-20260901-final`，`runId=a25cdcc3-b0bc-449c-82bf-d209b92e70bc`，`requestId=602ef06b-d197-4348-a4d7-f95ce2f2cc7c`。
- 自然语言请求：要求先从已入库内部知识库检索 Spring Boot 自动配置如何减少样板代码，再基于资料说明机制、边界和常见误区；若资料不足则明确说明，不能以公开常识补全。
- 主 ReAct 模型 `gpt-5.5` 在第一步自然选择了 `rag_retrieval_tool`，传入检索 query 与 `topK=8`；不是通过点名工具或测试桩强制调用。
- Live SSE 已收到 `RUN_STARTED`、`RUN_STATUS`、`LLM_RESPONSE`、`TOOL_STARTED`、`TOOL_RESULT` 与 `RUN_COMPLETED`。其中 Tool Start 的 `toolInvocationId=ca0e8823-a80d-491c-8ea3-0acb34b16985`、`association=PERSISTED`，证明普通 Tool 走既有账本/事件生命周期。
- Tool 实际完成 Vector、BM25、RRF 与最终 observation 投影，返回“知识库增强检索完成：最终命中 5 条可用资料”。Query Rewriter 已使用配置后的 `gpt-5.5`，日志中未再出现原先 `gpt-4.1` 的 `model_not_found` 或重试空转。
- Run 最终状态为 `COMPLETED`。模型识别出召回的 `kb_003.txt` 正文实际是 RAG 测试文档，不能支撑 Spring Boot 自动配置机制结论，因此明确回复内部资料不足；没有把公开常识伪装成内部证据。
- 已查询 `GET /api/v1/runtime-events/runs/a25cdcc3-b0bc-449c-82bf-d209b92e70bc`。History Replay 返回该次 `TOOL_STARTED`、`TOOL_RESULT` 和最终 `RUN_COMPLETED`，Tool 状态为 `SUCCEEDED`，与 Live、Ledger 中的同一调用事实一致。

## 本阶段尚未完成及其完成条件

### 提交状态

OpenSpec 任务已为 **12/12 完成**。代码仍尚未提交、推送或归档；完成条件是用户完成代码审核并明确批准提交。当前运行中的 8091 最新 jar 应保留，不作为“收尾”而自动停止。

## 执行中发现但不属于本阶段的范围

- 普通 Tool 的统一出口、DeepSearch/Report/图片生成的既有边界、并发工具调度、MCP 适配、Artifact 读取策略和图片工作台不在本变更范围内，未作顺手修改。
- 当前 RAG 仍是文本 RAG；多模态 RAG、GraphRAG、DeepSearch 自动入库和知识库上传 UI 均不在本阶段。
- 本次真实验收中，BGE Rerank 向 `http://192.168.100.128:6006/v1/rerank` 提交 20 个候选，在既有 30 秒 HTTP 预算内发生 `HttpTimeoutException`。当前 Reranker 部署在虚拟机且由 CPU 推理，较慢是该次超时的已知部署原因；30 秒仍应作为知识库查询的体验与保护预算，不应为迁就 CPU 推理而放宽。系统如设计记录 `rerank_fallback`，改用已成功得到的 RRF 粗排完成 Tool 和整轮 Run（Tool `durationMs=39821`，状态 `success`）。这验证了真实降级路径；但本次 Run 不构成“Rerank 在该 20 候选负载下正常成功”的性能或可用性证据。后续环境优化应迁移为本机 RTX 4060 的 GPU 推理部署，并在独立性能验收中重新验证候选量与延迟；本阶段不调低候选数、关闭 Rerank 或改写生产预算。

### 后续 RAG 质量与部署演进记录（非本阶段完成条件）

- **Reranker 部署迁移**：当前虚拟机 CPU 推理只作为现阶段可用部署。后续将 BGE Reranker 迁移到本机 RTX 4060 的 GPU 推理环境，并以真实请求重新测量 20 个及不同候选量下的时延、吞吐和 30 秒超时边界；不得把放宽 HTTP timeout 当作性能优化。
- **Observation 现状**：当前 `RagRetrievalTool` 已将最终排序后的切片作为 Agent 可见证据，而非仅返回“成功/失败”：最多 5 条（当前 `rerankTopK=5`）、每条最多 420 字、总 observation 最多 4800 字；包含知识库标签、来源、摘要、命中数和降级标记，不暴露 `chunk_id`、`storageKey`、ES 原始响应、全文、embedding 或底层检索表达式。这一边界适用于普通 ReAct Tool，和 Artifact 全文读取的上下文污染问题不同。
- **相关性质量门槛**：当前 Tool 投影层没有“低于固定分数即剔除”的硬阈值；本次最终回答“内部资料不足”是主 Agent 在收到 5 条摘要后，结合用户要求“不能以公开常识补全”以及召回资料主题不完全匹配所作判断，并非 Tool 把有结果硬判为无结果。后续可在 Rerank 正常返回时，经独立评测后引入可配置的 `minRerankScore` 或等价质量门槛，以剔除明显无关候选；不能直接混用 Vector、BM25、RRF 与 Rerank 的异构分数。
- **Rerank 降级时的策略**：Rerank 超时/不可用时继续使用 RRF 排名和 `rerank_fallback`，不应伪造相关性分数或因固定阈值误丢潜在证据。此时仍使用“最终条数 + 单条摘要长度 + observation 总预算”的防污染措施，并让 Agent 根据可见证据、任务目标与回答边界决定是否说明资料不足或调用其他能力。
- **资料质量与评测集治理**：真实验收暴露 `kb_003.txt` 标题与正文主题不一致，导致表面命中但不能支撑回答。后续应清理/标识这类测试或错配文档，并建立覆盖目标技术主题的真实知识库样本与检索评测集；这比单纯提高 `topK` 或盲调分数阈值更直接提升 RAG 的答案质量。

## 已修复且不应重复挂账的中间故障

- 初版内核直接对 Reranker 返回列表排序；当实现返回 `List.of(...)` 的不可变列表时会触发异常，错误地回退到未裁剪的 RRF 结果。已改为先复制到可变 `ArrayList` 后排序，并由完整链路测试验证最终 `topK` 语义恢复。
- 内核抽取时旧 Advisor 的英文 Prompt 少了 `the user that`。已恢复原文，并由旧 Advisor 兼容测试覆盖。
- ES/BGE adapter 自行吞掉外部异常时，新内核此前不能区分“无命中”和“已降级”。已增加只供运行时使用的受控 fallback marker，并由内核测试覆盖；模型侧不接收底层错误详情。
- `OpenAiQueryRewriter` 曾硬编码 `gpt-4.1`，而当前网关对该模型返回 `503 model_not_found`；主 ReAct `gpt-5.5` 本身可用。现已将 Query Rewriter 模型改为 `rag.query-rewriter.model` 配置，默认 `gpt-5.5`，并在开发配置中显式指定 `gpt-5.5`。定向测试与本次真实 ReAct 均验证该修复生效；这不是通过关闭 Query Rewrite 降低检索链路。
