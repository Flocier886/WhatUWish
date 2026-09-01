## Context

当前项目已具备 `session_ledger`、`run_ledger`、`llm_invocation_ledger`、`tool_invocation_ledger` 和 `artifact_ledger`，并已将 LLM/tool 的完整 request/response payload 持久化。`MemoryFacade` 同时组合 Redis 短期问答和 `LedgerMemoryExtractor` 的 session memory；ReAct 正式入口会将其写入 `AgentContext.memoryPrompt`。当前 V1 的问题是：它逐 run 查询并平铺 LLM/tool 摘要，tool 没有正式的 LLM 父调用关联，artifact 在 memory 中缺少可操作引用，且没有可供历史展示和调试使用的回放事件投影。

隔壁 master 的价值在于将历史组织为 `run -> llm invocation/ReAct cycle -> tool invocation -> artifact`，并通过 projector 把历史与实时展示收敛到同一事件形态。本项目不能机械复制其直接 DAO 协作和未保存完整 prompt 的设计；必须保持现有完整事实载荷、DDD repository 边界以及 Python 工具不直接访问 Ledger 的约束。

## Goals / Non-Goals

**Goals:**

- 为新的工具调用建立可持久、可审计的 LLM 父调用关联，并提供 session/run 批量读取模型。
- 从完整事实载荷中构建结构化、受预算控制的 session history memory，支持 ReAct、Workflow、Auto 和 Fixed 正式入口。
- 将历史账本投影为稳定、有序、包含来源指针的领域回放事件，覆盖普通 LLM/tool/artifact/最终结论/失败场景。
- 让 memory 与 replay 共享同一事实读取和关联规则，避免分别解析表字段。
- 为未来 rich tool 添加 projector 扩展点，但仅实现通用 projector。

**Non-Goals:**

- 不创建独立长期语义记忆表、用户偏好系统或 Memory RAG。
- 不把完整 invocation payload、artifact 正文或运行内 `AgentContext.memory` 全量注入后续 prompt。
- 不开发 Controller、SSE/WebSocket、前端页面或即时流事件发送。
- 不将本地 artifact storage 迁移到 OSS/S3/MinIO。
- 不预建没有真实业务需求的 rich tool 专表、专用 output reader/writer 或专用 projector。

## Decisions

### 1. 以 LLM invocation 作为 ReAct cycle 的持久关联锚点

`tool_invocation_ledger` 将增加可空的 `llm_invocation_id`，新工具调用必须在记录时写入当前触发它的 LLM invocation。`ArtifactLedgerEntity` 已关联 tool invocation，因此 artifact 可沿该关系归属到 cycle。

运行时通过 `AgentContext` 保存当前已完成并落账的 LLM invocation 标识；工具执行器在记录 tool invocation 时携带该标识。并行 tool calls 共享同一父 LLM invocation，并通过已有 `toolCallId` 与分发顺序保持稳定排序。

选择此方案而不是只用 `stepNo` 或运行时临时 Map，因为同一步可有多个 LLM 调用、并行工具调用和重试；持久外键式关联才能支撑可靠回放。选择可空字段而不是强制回填历史数据，因为旧记录无法可靠推导时必须保留事实上的未知关系。

对于历史数据，读取层只允许在完整 LLM response payload 中以相同 `toolCallId` 证明父子关系时标记为“推断关联”；无法证明的工具以 orphan event 降级输出，不伪造父 LLM invocation。

### 2. 增设面向执行结构的批量读取模型

新增 `ExecutionLedgerReadService` 或等价领域读取服务，按 session 或 run 批量读取 run、LLM、tool、artifact，并组装不可变的执行结构视图。Repository 层需要提供批量查询端口，避免 `LedgerMemoryExtractor` 对每个 run 调用一次 `queryRunView`。

读取模型的职责是关联与排序，不负责 prompt 文本生成，也不修改事实数据。推荐排序规则为：run 按开始时间，LLM 按开始时间/调用序号，tool 按父 LLM、分发顺序和开始时间，artifact 按 tool/run 创建时间。缺少排序字段时使用稳定 ID 作为最后降级，保证同一事实集的投影顺序稳定。

这比直接让 memory、replay 分别查询 DAO 更符合本项目已有的 repository 分层，也让未来前端和评估系统共用同一读取口径。

### 3. Session memory 是受预算的执行历史投影，不是长期记忆库

`StructuredSessionMemoryBuilder` 将建立在执行结构读取模型上。它排除当前 run，只读取同 session 的完成或可解释历史；以最近 run 为优先，提取 run 结论、可复用 tool observation、失败信息、artifact 引用和必要的 LLM 输出上下文。

Memory 候选必须保留 source pointer（runId、llmInvocationId、toolInvocationId、artifactId）供日志、测试与未来按需读取使用。进入 prompt 的文本不必暴露所有内部 ID，但 artifact 必须至少提供稳定 artifactId 或 storageKey、文件名、用途摘要与按需读取提示。文件正文只能通过现有 artifact read 能力按需获取。

Redis 短期问答仍由 `MemoryFacade` 单独加载；当前 run 的 assistant/tool 消息仍由 `AgentContext.memory` 处理。三者仅在 Context Assembler/Facade 汇合，禁止将同一段完整内容在 task、短期 memory、ledger memory 和运行内 memory 中重复拼接。

不将任意 LLM 文本宣称为“已确认事实”。本次只构建 session history memory；用户确认、持久化偏好、冲突消解和跨 session 语义检索留给长期记忆版本。

### 4. 用统一领域回放事件投影历史事实

新增 `ExecutionReplayService`、`ReplayFactBundle`、`ReplayEvent` 与 `ReplayProjector` 或等价对象。`ReplayEvent` 必须包含稳定事件类型、顺序、发生时间、run/cycle/tool/artifact 来源指针、面向展示的受控 payload 和 artifact refs。

最小事件类型覆盖：LLM response/thought、tool invocation/result、artifact、final result、run failure。普通工具由默认 projector 将参数摘要、`llmObservation` 或受控错误转换为事件；artifact 只附带真实可见且未删除的产物引用。最终结果不存在或不可读时，使用 run summary/error 生成明确的 fallback 事件。

回放投影是“展示型回放”，不执行工具、不再次调用 LLM、不读取 artifact 正文。这样既能在当前无前端时作为领域测试对象，又能在下一版本直接作为 SSE/HTTP/前端的数据基础。

### 5. rich tool 使用注册扩展点而非预置表结构

定义 `ToolReplayProjector` 与 registry：默认 projector 处理所有普通工具，未来某个 rich tool 只有在其真实结构化结果需要专业展示时，才新增对应 projector 和强类型输出读取器。

选择插件式注册而不是在本次复制 master 的全部 rich tool 类，原因是当前项目尚未拥有那些稳定业务工具；提前建立专表会制造无主代码并扩大迁移面。

## Risks / Trade-offs

- [新关联字段只能覆盖新运行，历史数据存在缺口] → 历史读取只在 `toolCallId` 可证明时标记推断关联，其余输出 orphan 事件与关联缺失标记。
- [完整 payload 很大，批量 session 读取可能放大 I/O] → repository 查询限制 run 数量，按最近优先读取；memory/replay 使用独立配置上限并只解析需要的字段。
- [历史 memory 可能与 Redis 短期摘要或当前 run memory 重复] → 在 Facade 中保留来源分区，按 source pointer 和文本语义去重，并禁止回写 memoryPrompt 到 task。
- [把 LLM 自由文本当作稳定事实会误导后续决策] → 标注来源和置信度，不新增“已确认”语义；仅将其作为 session history 的受控上下文。
- [回放 payload 若直接复制完整事实会泄漏敏感内容或超出前端预算] → projector 仅输出展示级字段和 artifact refs；完整 payload 继续通过受控 Ledger 事实查询读取。
- [rich tool 未来扩展改变通用事件协议] → 固定公共事件 envelope，专用 projector 仅扩展受控 payload 与 artifact refs。

## Migration Plan

1. 新增 tool invocation 的 `llm_invocation_id` 可空列及查询索引，保留现有列和 payload，不删除或改写历史事实。
2. 更新领域实体、PO、mapper、repository 和内存仓储，使新写入链路能够保存父 LLM invocation。
3. 在 LLM 记录与工具执行主链路中传递当前 LLM invocation 标识；先以单元和真实 ReAct 验证同一 cycle 的关系。
4. 引入批量执行读取模型，并将 memory extractor 改为使用它；保留旧查询 API 作为兼容入口。
5. 引入 replay bundle/projector/service；先提供领域服务与测试，不增加前端或传输端点。
6. 灰度验证历史数据：有证明的记录可推断关联，无法证明的记录显示为 orphan，不做危险回填。
7. 若新链路异常，可停止写入新的关联值并回退到现有按 run/step 的查询；新增列可保持为空，完整原始事实与既有查询不受影响。

## Open Questions

- `llmInvocationId` 的运行时传递应由 `LlmExecutor` 返回记录结果，还是由 ReAct 记录点显式写入 `AgentContext`；实施前需要以现有所有 LLM 调用入口为准选择唯一责任方。
- 历史 memory 的默认 run 上限、字符/token 预算和失败 run 保留数量需要结合真实 ReAct 跨 run 测试确定，不能沿用临时常量作为最终产品策略。
- 下一版本前端确定实时事件协议后，`ReplayEvent` 是否需要直接成为其 DTO，还是由 application 层转换为前端 DTO；本次只固定领域语义和来源指针。
