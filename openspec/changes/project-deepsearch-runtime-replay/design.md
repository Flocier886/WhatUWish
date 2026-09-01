## Context

`persist-deepsearch-runtime-progress` 已把 Python DeepSearch SSE 转成 append-only `runtime_event_ledger` 事实，并在事务提交后发布 `TOOL_PROGRESS`。`enrich-deepsearch-runtime-presentation` 又将搜索候选、选源、抓取、证据、artifact 与完成摘要收敛为受控且版本化的 presentation payload。

当前链路在“写入之后”断开：Live `RuntimeEventSessionRegistry` 给事件分配临时 UUID 和内存 sequence，TypeScript 白名单不接受 `TOOL_PROGRESS`；History `ExecutionLedgerReadService` 没有读取 `IRuntimeEventLedgerRepository`，`RuntimeReplayEventMapper` 只能把一个 `ToolReplayEntry` 投影为一个 `TOOL_RESULT`。因此既不能历史回放多条过程事实，也不能用一份前端 renderer 同时处理 Live 与 History。SSE 订阅断开后，客户端只保留局部内存事件且不作后端回补。

本设计的利益相关方是运行中的用户、历史 Run 查看者、DeepSearch 工具维护者和未来具有稳定展示契约的 Rich Tool 维护者。权威数据仍由 ledger / artifact 持有；Runtime DTO 是后端拥有的展示投影；LLM observation 与 ReAct context 不在本变更中改变。

## Goals / Non-Goals

**Goals:**

- 让同一条已提交 DeepSearch 过程事实在 Live SSE 与 History Replay 中拥有相同的稳定事实身份、presentation kind/schema/data 和安全边界。
- 让 Run 的历史时间线保留 LLM、Rich Tool 过程、普通工具终态、artifact 和 Run 终态之间可解释的确定性顺序。
- 让前端产品化展示首批 DeepSearch 数据源处理过程，并防止同一个 artifact 出现两张互不关联的卡片。
- 在 Live SSE 非终态断开时，以 History Replay 回补已经提交的事实，避免把“连接断开”伪装成“过程不存在”。
- 用针对 Rich Tool 的专属读取/投影器隔离领域解释，同时保持 `runtime_event_ledger` 作为所有 Rich Tool 共用的过程事实基础设施。

**Non-Goals:**

- 不新增按来源、抓取、证据或阶段拆分的数据库业务表，不回退到内存聚合后写 `stages_json`。
- 不提供 artifact 正文、下载、预览 URL、鉴权、OSS 迁移或前端直接访问 artifact storage。
- 不把网页正文、报告全文、证据全文、prompt、模型原始响应、token、认证信息或绝对路径发送到 Runtime SSE、Replay 或前端。
- 不改变 DeepSearch 的研究决策、Python 内部 LLM ledger、ReAct observation、Java 工具并发语义或通用工具的 `DefaultToolReplayProjector`。
- 不在本阶段实现可从中断处继续订阅同一个尚未结束 Run 的新的 SSE 协议；回补只保证恢复已经持久化的事实。

## Decisions

### 1. 以持久化 `runtime_event_id` 作为 Rich Progress 的稳定事实身份

每条通过校验并提交的 `runtime_event_ledger` 记录已有不可变 `runtime_event_id`。Java 将它放入 `ToolProgressPayload.runtimeEventId`，并允许 `RuntimeEventDraft` 携带显式的 `eventId`；registry 发布该事实时必须复用此 ID，而不是另行生成 UUID。History 投影也使用相同 ID。

普通运行事件继续由 registry 或 History mapper 生成其现有 event ID。客户端对 `TOOL_PROGRESS` 以 `runtimeEventId`（与顶层 `eventId` 相同）去重，对通过 `REPLAY_LOADED` 重建的整段历史以 Replay 结果替换局部事件集合，而非将临时 Live 事件盲目追加。

选择此方案而不是只扩展 `RuntimeEventDraft.factKey()`：`factKey` 仅解决单个内存 session 内的重复发布，不能连接 Live 与 History，也不能在重连回补或页面状态合并时作为可传输身份。选择它而不是为所有 Runtime Event 改造为持久化 ledger：本阶段只让已经具备持久化权威来源的 Rich Progress 使用稳定 ID，避免无关的通用事件模型重写。

### 2. 用 DeepSearch 专属 Replay Projector 解释事实，用通用 Assembler 编排 Run 时间线

新增 `DeepSearchRuntimeReplayProjector`，它按 `toolInvocationId` 顺序读取已提交的 `runtime_event_ledger` 记录，重新校验 `presentationKind`、schema 版本和受控数据，构建内部 Rich Progress 投影。它不得读取 Python 原始 SSE、不得重新生成 observation、不得解释其他工具的任意 payload。

新增或扩展 Runtime Replay assembler，使其接收既有 ledger Replay 与专属 Rich Progress 投影后生成统一 `RuntimeEvent` 列表。合并规则为：

1. 保留既有普通 ledger timeline 的稳定顺序。
2. 对每个 `ToolReplayEntry`，将同一 `toolInvocationId` 的 Rich Progress 按 `runtime_event_ledger.sequence_no` 升序插入该调用的 `TOOL_RESULT` 之前。
3. 过程事实内如 `occurredAt` 相同，使用 `sequence_no`，再使用稳定 `runtime_event_id` 打破平局；不得依赖格式化时间文本排序。
4. 输出阶段重新分配从 1 开始、Run 内唯一的 `RuntimeEvent.sequence`。Live sequence 表示到达顺序，History sequence 表示此确定性回放顺序；两者不要求数值相等，事实身份和 payload 必须相等。
5. 若过程事实关联的工具调用在历史中不存在，仍输出其 `TOOL_PROGRESS`，同时把 Replay 标记为 `incomplete` 并保留受控关联信息，不伪造一个 `TOOL_RESULT`。

不把多条 Progress 塞进 `ToolReplayEntry`，因为该对象和 `DefaultToolReplayProjector` 的职责是一次工具调用的一条终态 observation。也不把所有事件按 `occurredAt` 全局排序，因为相同时间戳、时钟偏差和未来并发都不能提供领域顺序。

### 3. artifact 保持通用正式卡片，Rich Progress 只提供关联状态

`artifact_created` Progress 继续作为真实过程事实并在时间线详情中可见，但前端的主要 artifact 卡片仍由既有 `ARTIFACT_CREATED` 事件拥有。前端使用 `artifactId` 将 `deep_search.artifact.v1` 与对应正式 artifact 关联：当正式 artifact 已存在时，不渲染第二张独立产物卡；当它尚未到达时，过程区只显示“产物已登记”的受控状态，随后就地关联正式卡片。

这样既不删除 runtime fact，也不创建 DeepSearch 私有 artifact 模型。替代的“只保留 Rich artifact 事件”会破坏现有通用 artifact 入口；“两张卡都展示”会把同一产物误导为两份交付物。

### 4. presentation 契约由后端白名单重验，前端按 kind/schema 显式渲染

Java History projector 与 Live 发布共用 `ToolProgressPayload`，并仅接受现有首批：

- `deep_search.search_results.v1`
- `deep_search.source_selection.v1`
- `deep_search.fetch_results.v1`
- `deep_search.evidence_summary.v1`
- `deep_search.artifact.v1`
- `deep_search.completed.v1`

前端在单一 DeepSearch presentation 适配器中按 `presentationKind` 和 `presentationSchemaVersion` 窄化 `presentationData`，使用受控的来源列表、状态、计数、摘要、原因、quote preview 和 artifact 引用渲染。未知 kind、未知 schema 或字段验证失败时，显示受控的“该过程详情暂不可展示”状态，并仍保留阶段/状态/时间，不 JSON.stringify 原始 payload。

新的 v1 presentation 补齐来源 provenance：候选来源有 `sourceId`；选源、抓取和 evidence 必须提供可关联的 `sourceId`，选源若来自候选集还必须提供 `candidateSourceId`。新写入事实不满足该约束时由 Java 拒绝发布。历史开发数据缺少关联字段时仅显示单条来源信息及“无可追溯候选来源”，不引入迁移、双写或多版本兼容层。

### 5. 断线采用“持久化事实回补”，不是伪造的实时续订

`RuntimeProvider` 捕获非主动取消的 SSE 错误后，调用 `getRunReplay(runId)`；成功时以 Replay 事件原子替换该 Run 的本地事件，并依据 Replay 的终态更新运行状态。若 Run 仍未终态，客户端显示已回补但当前连接已断开，用户可刷新该 Run；不得把它标记为成功或失败。回补失败时保留已经展示的事件并报告受控错误。

本阶段不新增“从 event ID 继续订阅”的 HTTP API，也不试图在已被 registry 回收的 Live session 后接收未来事件。这样的协议需要原子 catch-up 与订阅交接语义，单独设计后才能保证无丢失、无重复。

### 6. 数据库和安全边界保持最小化

本阶段优先复用 `runtime_event_ledger` 的 `runtime_event_id`、归属字段、`sequence_no`、presentation 字段和 `artifact_id`，通过 repository 查询接口满足 Replay。只有在性能审计证明需要时，才为 `(run_id, tool_invocation_id, sequence_no)` 新增带中文 COMMENT 的读取索引；不增加业务列，不回填旧行。

历史投影必须走同一 presentation mapper 或等价的受控反序列化验证，不能把 `payload_json` 原样暴露。详情和列表均受既有条数、字段长度与敏感字段排除约束，artifact presentation 不得泄露 `storageRef` 或 `storageKey`。

## Risks / Trade-offs

- [Live 与 History sequence 数值不同] → 明确 sequence 是各自传输批次的顺序，跨通道用持久化 `runtimeEventId` 识别同一事实；History 使用确定性语义顺序。
- [历史数据缺少新 provenance] → 不迁移或伪造关系，前端用受控的“无可追溯候选来源”降级，并将 Replay 标记为可能不完整。
- [Replay 引入额外读取] → repository 按 Run/Invocation 批量读取，限制 payload 和条数；必要时用已注释的组合索引，避免 N+1 查询。
- [正式 artifact 与过程事实到达顺序不同] → 用 artifactId 关联并在 reducer 中折叠展示，底层两个事实均保留。
- [SSE 断开后的未来事件仍会遗漏] → 回补保证已提交事实；完整续订协议明确留给独立变更，界面不得承诺实时继续。
- [前后端契约漂移] → Java / TypeScript 均以显式 kind/schema 白名单、契约测试和未知版本受控降级防护。

## Migration Plan

1. 先完成后端模型、repository 读取、Replay assembler 和 DTO 测试，使 History 可在不依赖前端的情况下投影已存在的过程事实。
2. 扩展 SSE 序列化与 TypeScript 类型守卫，确保 Live 与 History 的 `TOOL_PROGRESS` 形状一致；部署期间旧前端忽略或拒绝新事件不影响 ledger 事实保存。
3. 实现 renderer、artifact 关联折叠和断线回补，并完成 reducer / API 数据源测试。
4. 在真实 DeepSearch ReAct Run 中验证：Live 看见来源与抓取，断线后可回补，Run 完成后 History Replay 呈现同一批事实且无重复 artifact 卡片。
5. 回滚时可回退前端和 Replay 投影代码；`runtime_event_ledger` 作为 append-only 事实不回滚、不删除。若新增读取索引，保留它不影响旧版本运行。

## Open Questions

- 无阻塞性开放问题。本阶段固定采用历史回补而非运行中续订；Java 多工具并发时的跨调用总顺序将在其独立变更中重新定义，当前仅保证现有串行 ReAct 与单一 DeepSearch 调用内的确定性顺序。
