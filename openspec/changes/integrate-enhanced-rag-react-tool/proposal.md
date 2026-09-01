## Why

旧版项目已经具备 Query Rewrite、向量召回、BM25、RRF 融合、Rerank 精排及离线评测能力，但它被绑定在旧 Flow / Spring AI Advisor 的自动 Prompt 注入方式中，无法被新版 ReAct Runtime 按需、正式地使用。面试准备前需要把已有能力以不降低检索质量的方式接入新运行时，使知识库检索成为 Agent 可选择、可观测、可回放的正式工具。

## What Changes

- 从现有 `RagAnswerAdvanceAdvisor` 中抽取可复用的增强检索内核，完整保留 Query Rewrite、PgVector 语义召回、ES/BM25 关键词召回、RRF 融合、Rerank 精排及既有降级语义。
- 新增正式 Java `rag_retrieval_tool`，让 ReAct 根据任务需要调用增强检索，而不是向每一轮模型请求自动注入知识库上下文。
- 让旧 Advisor 改为复用该检索内核后仅负责旧 Flow 的 Prompt Context 注入，避免两份增强检索逻辑长期分叉。
- 将检索结果收口为受控的 Tool observation 与结构化输出；向 LLM 提供最终精排后的证据摘要、来源和知识标签，不泄露向量库、ES、内部存储或完整原始内容。
- 沿用普通 Tool 生命周期，使 RAG 调用自然进入既有 Ledger、Live SSE、History Replay 和 ReAct observation 机制；不新增 Rich Tool 协议、Artifact、专属表或前端专属 Renderer。
- 补充内核、Tool 装配、受控 observation、检索降级与 ReAct 工具使用的定向测试，并复用已有 RAG 离线评测资料验证不退化。

## Capabilities

### New Capabilities

- `enhanced-rag-react-tool`: 将已有增强 RAG 检索链以正式 ReAct Java Tool 方式提供，并保持旧 Advisor 的兼容复用。

### Modified Capabilities

- 无。

## Impact

- 受影响领域代码：旧 `RagAnswerAdvanceAdvisor`、新的增强检索内核与 `rag_retrieval_tool`。
- 受影响运行时装配：`DefaultToolCollectionFactory`、`ReactorConfig` 对应 YAML 工具定义与默认启用列表。
- 复用既有依赖与基础设施：`PgVectorStore`、`OpenAiQueryRewriter`、`EsBm25KeywordRetriever`、`BgeRerankerV2M3Client`、既有 RAG 入库和评测资源。
- 不修改文件服务、Rich Tool SSE、Artifact 数据模型、Ledger 表结构、Python 服务或前端数据协议。
