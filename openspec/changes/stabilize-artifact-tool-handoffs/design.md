## Context

当前 DeepSearch 的 `artifact_created` 事件已经由 `ArtifactRuntimeRegistrationService` 完成两件事：写入 `artifact_ledger`，并将正式 `ArtifactRuntimeBinding` 注册到当前 `AgentContext.artifactRuntimeRegistry`。Report 则要求 LLM 显式传入 `inputArtifactIds`，之后由 `ReportInputArtifactResolver` 再从 Ledger 校验当前 Run、会话、可见性、文本类型、大小与 locator。

这使得“DeepSearch 完成后生成正式报告”多出一层由 LLM 手工转抄 Artifact ID 的协调动作。当前运行时已经拥有该动作所需的权威事实，缺少的是由下游业务 Tool 按受控规则发现候选输入的能力。

## Goals / Non-Goals

**Goals:**

- 让 `report_tool` 在未提供 `inputArtifactIds` 时，自动消费当前 Run 中 DeepSearch 已登记的研究材料。
- 保留显式 `inputArtifactIds` 调用，并保持其精确选择、当前 Run 授权和大小预算语义。
- 让自动选择的真实 Artifact ID 在 Java 内部物化后，继续复用现有 Report 私有 Python 请求、执行投影和回放记录。
- 让 DeepSearch observation 只传达“研究材料已可被正式报告消费”的业务状态，不要求模型先读取正文或转写 ID。
- 将“按工具边界治理普通 Python Tool”的后续问题记录为范围外待办，不在本次重构通用 Adapter。

**Non-Goals:**

- 不将 DeepSearch 与 Report 强制串联；Agent 是否调用 Report 仍由用户交付意图决定。
- 不把当前 Session 的全部历史 Artifact 或任意文件自动喂给 Report；自动选择严格限于当前 Run 的 DeepSearch 研究材料。
- 不新增 Artifact 主表、平行文件索引、前端 API、SSE 事件或 Python 通用工具协议。
- 不接入 RAG、生图或数据分析；它们未来复用本次输入发现合同，但各自另立变更。
- 不在全局 ReAct Prompt 中添加工具顺序硬规则。

## Decisions

### 1. 以现有 Runtime Registry 作为当前任务候选视图，以 Ledger 作为最终授权事实

新增一个小型的 Report 输入候选解析职责，从 `AgentContext.artifactRuntimeRegistry.listDeliverableOutputs()` 中取得当前 Run 已登记的候选，并仅接受来源工具为 `deep_search_tool`、`artifactType=research_source_package` 的产物。候选只携带 Artifact ID 进入后续解析；真实文件属性、存储 locator 和可读性仍由既有 `ReportInputArtifactResolver` 从 `artifact_ledger` 重新校验。

这避免再建“Artifact Context”缓存或数据库表，同时不把运行期 registry 当作安全/持久化权威。

备选方案是直接查 `artifact_ledger.findByRunId` 并按字段筛选。该方案能运行，但会让 Report 对完整历史账本做广义扫描，且丢失“本次 Agent 已将哪个 Artifact 纳入当前运行上下文”的语义。因此本次优先 registry，Ledger 只承担最终授权。

### 2. Report 采用“显式优先、自动兜底”的双模式

`ReportStartRequest` 允许 `inputArtifactIds` 缺省：

- 调用方显式传入非空列表时，保持现有语义，且不自动追加其他 Artifact。
- 调用方未传入或传入空列表时，由 Java 从当前 Run 的研究材料候选中物化输入 ID；若没有合格候选，返回明确的 `report_input_missing` 业务错误。

开始请求在解析后的 `inputArtifactIds` 上继续走现有 `withResolvedInputs` 与 `toPythonPayload`，确保 Python 不知道这是显式还是自动选择，也不接触未授权 locator。

备选方案是新增暴露给 LLM 的 `scope` 参数。它会增加模型需要理解和选择的参数，当前第一目标是让自然报告任务少一个协调步骤，因此先不暴露。未来 RAG 等消费者可在独立设计中根据场景决定是否需要显式 scope。

### 3. 自动候选仅限当前 Run 的 DeepSearch 来源材料包

自动候选必须同时满足：

- `ArtifactRuntimeBinding` 为可见的 `output`；
- 来源 `toolName` 为 `deep_search_tool`；
- `artifactType` 为 `research_source_package`；
- 有非空 `artifactId`；
- 后续通过既有 Report Resolver 的 Run、Session、删除、MIME、大小、locator 校验。

不把普通搜索文件、历史 Run 文件、生成报告、图片或用户未来上传文件隐式纳入本次默认输入。这一限制保证自动模式不会随着同 Run 工具数量增加而产生隐性污染。

### 4. Observation 只表达业务可交接性，不承载手工参数教程

DeepSearch 成功 observation 保留研究摘要、来源量、限制和 Artifact 可交付事实；删除“必须将这些 ID 作为 `inputArtifactIds`”的指令。它应提示：若用户需要正式报告，直接调用 `report_tool`，该工具将受控使用本次已交付研究材料。

这不是通过 Prompt 强制链路，而是让 Tool 的输入能力和 observation 语义一致。

### 5. 后续普通 Python Tool 治理单独记录

本次只解决 Rich Tool 之间的 Artifact handoff。`PythonToolAdapter` 的边界分类、`artifact_save` / `web_fetch` 等普通工具 observation 与 locator 泄露审计，记录到 release handoff 的范围外事项，后续单独提出变更。

## Risks / Trade-offs

- [运行期 registry 缺少绑定导致自动模式没有候选] → 返回可诊断的 `report_input_missing`，不静默降级为任意历史 Artifact；显式 ID 模式仍可使用。
- [同 Run 有多个 DeepSearch 材料包] → 自动模式按 registry 注册顺序选择全部合格候选，并继续受现有最多 12 个和总大小预算约束；显式模式用于精确选择。
- [模型误调用 Report 但用户未要求交付] → 本次不以自动输入改变工具选择；是否调用 Report 仍由模型和用户意图决定。
- [自动模式掩盖输入来源] → 在 Report 的结构化执行结果和专属执行记录中保存物化后的实际输入 Artifact ID 与数量，便于 Ledger/Replay 追溯。
- [未来 RAG 需要不同候选规则] → 不在 Report Resolver 中硬编码通用消费者逻辑；仅抽取足够小的当前 Run 候选读取能力，RAG 未来建立自己的筛选规则。

## Migration Plan

1. 先扩展 Java Report 启动请求和候选解析，保留原有显式调用的全部测试。
2. 更新开发与测试配置中的 Report schema：`inputArtifactIds` 改为可选，描述自动消费当前 Run 研究材料的条件。
3. 调整 DeepSearch observation，补充 Java 定向测试和配置契约测试。
4. 通过已有 Python / Java 离线定向测试验证后，由用户正常启动服务执行自然任务验收。
5. 回滚时恢复 `inputArtifactIds` 为必填即可；无数据库迁移或已持久化数据转换。

## Open Questions

- 未来 RAG 入库是否需要让用户选择目标知识库，或由 Agent 从明确工具参数中选择；这属于 RAG 变更，不影响本次 Report 输入发现。
- 普通 Python Tool 的 Artifact producer / consumer 边界应以哪些工具为首批审计对象；已记录为后续治理，不阻塞本次实现。
