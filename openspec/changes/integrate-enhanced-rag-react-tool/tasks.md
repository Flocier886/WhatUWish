## 1. 增强检索内核收口

- [x] 1.1 审计 `RagAnswerAdvanceAdvisor` 的 Query Rewrite、向量召回、BM25、RRF、Rerank、`qa_*` metadata 与既有异常语义，确定可抽取的最小接口和结果模型。
- [x] 1.2 新增共享增强检索内核及受控结果对象，复用现有 QueryRewriter、KeywordRetriever、Reranker 与 PgVector 基础设施，支持可选 `knowledgeTag` 过滤和阶段诊断。
- [x] 1.3 将 `RagAnswerAdvanceAdvisor` 改为调用共享检索内核，仅保留旧 Flow Prompt Context 注入与 `qa_*` metadata 兼容投影。
- [x] 1.4 为共享检索内核补充 Query Rewrite、BM25、RRF、Rerank、标签过滤及逐层降级的定向单元测试。

## 2. ReAct RAG Tool 接入

- [x] 2.1 新增 `RagRetrievalTool`，解析并限制 query、knowledgeTag、topK，调用共享增强检索内核，返回受控 `ToolResultPayload`。
- [x] 2.2 定义 observation 与 structured output 映射：仅暴露最终证据的有限摘要、来源/标签、阶段数量和降级信息，避免泄露原始全文和基础设施细节。
- [x] 2.3 在 `DefaultToolCollectionFactory` 增加明确的 `rag_retrieval` 工具类型与依赖装配，保持普通 Tool 生命周期。
- [x] 2.4 在开发/测试工具配置中注册 `rag_retrieval_tool`，加入默认启用列表并写明按需使用、非自动上下文注入的工具描述。

## 3. 回归与真实验收

- [x] 3.1 扩展 Tool Factory、Tool Runner、ReAct observation 的定向测试，验证 RAG Tool 的定义、生命周期、受控 observation、无命中与基础向量失败语义。
- [x] 3.2 回归旧 Advisor 的完整增强检索测试和既有离线评测，确认共享内核抽取未改变旧入口的阶段信息或检索结果语义。
- [x] 3.3 在已配置的真实中间件与已有知识库数据上执行一次自然语言 ReAct 验收，核对 Query Rewrite、Vector/BM25/RRF/Rerank、Live SSE、Ledger 和 History Replay；若某一外部增强依赖不可用，记录实际降级证据而非降低生产预算伪造成功。
- [x] 3.4 编写本阶段交接文档，分别记录已验证事实、本阶段未完成条件、范围外问题及已修复中间故障，不提交、推送或归档，等待用户审核批准。
