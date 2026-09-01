## ADDED Requirements

### Requirement: 增强检索内核可被旧 Advisor 与 ReAct Tool 共用
系统 SHALL 将 Query Rewrite、向量召回、可选 BM25 关键词召回、RRF 融合和可选 Rerank 精排收口为可复用检索内核；旧 `RagAnswerAdvanceAdvisor` 与新 ReAct Tool MUST 调用同一内核，而非各自复制检索实现。

#### Scenario: 旧 Advisor 获取增强检索结果
- **WHEN** 旧 Flow 使用 `RagAnswerAdvanceAdvisor` 处理带 RAG 配置的请求
- **THEN** 系统 MUST 从共享内核取得最终文档与 `qa_*` 阶段信息，并仅由 Advisor 完成旧 Prompt Context 注入

#### Scenario: 新 ReAct Tool 获取增强检索结果
- **WHEN** ReAct 调用 `rag_retrieval_tool`
- **THEN** 系统 MUST 使用同一共享内核获取最终文档，但不得执行旧 Advisor 的自动 Prompt Context 注入

### Requirement: ReAct 可按需调用完整增强 RAG Tool
系统 SHALL 注册 `rag_retrieval_tool` 为正式普通 Java Tool。该工具 MUST 接受 query、可选 knowledgeTag 与受控 topK，并完整执行已有 Query Rewrite、PgVector 召回、ES/BM25、RRF 与 Rerank 策略。

#### Scenario: 有标签的完整增强检索
- **WHEN** Agent 使用 query 和 knowledgeTag 调用 `rag_retrieval_tool`，且增强依赖可用
- **THEN** 系统 MUST 将标签用于向量和关键词检索范围，并向 Agent 返回最终精排后的受控检索证据

#### Scenario: 未指定知识库标签
- **WHEN** Agent 仅传入 query 调用 `rag_retrieval_tool`
- **THEN** 系统 MUST 在可访问知识库范围内执行增强检索，且不得要求模型构造底层 filter expression

### Requirement: 增强检索必须遵守分层降级语义
系统 MUST 在可选增强环节失败时保留仍可用的检索结果，并明确记录降级信息；仅当基础向量检索不可用时才将工具调用标记为失败。

#### Scenario: Query Rewrite 不可用
- **WHEN** Query Rewrite 异常、超时或没有返回有效改写文本
- **THEN** 系统 MUST 使用原始 query 继续执行后续检索，并在受控结构化结果中标记该降级

#### Scenario: BM25 或 Rerank 不可用
- **WHEN** BM25 或 Rerank 执行失败
- **THEN** 系统 MUST 分别回退到向量召回结果或 RRF 粗排结果，而不得丢弃已成功召回的文档

#### Scenario: 基础向量检索不可用
- **WHEN** PgVector 基础检索失败
- **THEN** 工具 MUST 返回明确的失败状态和“未获得可信知识库证据”的 observation，且不得伪造命中文档

### Requirement: RAG Tool observation 必须受控且支持下一步决策
系统 SHALL 将最终检索结果映射为适合 ReAct 下一轮消费的 observation，并将受控诊断摘要写入 structured output；输出不得包含完整原文、embedding、内部存储定位、ES 原始响应、索引配置或底层 filter expression。

#### Scenario: 命中可用知识库证据
- **WHEN** `rag_retrieval_tool` 成功得到最终文档
- **THEN** observation MUST 包含有限的来源/知识标签、摘要、命中数量和“仅依据已召回资料作答”的边界提示

#### Scenario: 知识库未命中
- **WHEN** 基础检索成功但最终没有可用文档
- **THEN** observation MUST 明确说明当前知识库未检索到足够资料，供 Agent 决定是否说明限制或调用其他 Tool

### Requirement: RAG Tool 使用既有普通 Tool 运行事实链路
系统 MUST 通过既有普通 Tool 生命周期记录 `rag_retrieval_tool` 的开始、结束、受控输出和失败结果，使 Live SSE、History Replay 与 ReAct observation 使用同一调用身份；本能力不得新增 Rich Tool 专属协议、Artifact、专属执行表或前端专属渲染。

#### Scenario: 成功调用可回放
- **WHEN** `rag_retrieval_tool` 成功完成
- **THEN** 系统 MUST 通过既有 Tool Ledger 与 Runtime Event 机制在 Live 和 History Replay 中展示该调用的受控结果

#### Scenario: 配置可关闭
- **WHEN** 运行环境从默认启用工具列表移除 `rag_retrieval_tool`
- **THEN** 新 ReAct Tool MUST 不再被暴露，且旧 RAG Advisor 与既有其他工具不受影响
