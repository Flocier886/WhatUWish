## Context

实时 Runtime Event v1 已经通过 SSE 向前端发布，并且前端 reducer 已能消费 `REPLAY_LOADED`。另一方面，ledger 已正式保存 Session、Run、LLM invocation、Tool invocation 和 Artifact；`ExecutionLedgerReadService` 可稳定关联这些事实，`ExecutionReplayService` 可按 Run 或 Session 重建回放时间线。

当前断点位于展示边界：领域回放时间线的字段和事件形态与 Runtime Event v1 不完全一致；`RuntimeEventController` 没有历史 GET API；前端 `RuntimeEventApiDataSource` 的 session/Run/replay 方法只是进程内占位。现有 `ReplayProjector` 还会把 storage 引用放入 artifact payload，不能直接作为浏览器 API。

审计还发现 Run 账本当前只在 Session 中维护 `latestQueryText`，不能用它安全恢复每次 Run 的原始任务。否则同一 Session 的后续提问会覆盖前一次 Run 在历史界面中的问题文本。

本项目当前没有登录功能，部署语义是本地单用户。该语义不等于所有 Run 属于一个 Session：浏览器每次新增对话窗口生成新的 UUID sessionId，后端 ledger 以该 ID 为会话边界，历史查询必须按它精确隔离。

## Goals / Non-Goals

**Goals:**

- 为已持久化的 Session 和 Run 提供正式、只读、后端拥有的历史展示 API。
- 将历史事实装配为 Runtime Event v1，使实时 SSE 与历史 HTTP 进入相同的前端 reducer、ConversationStream 和 Timeline 渲染逻辑。
- 维护 Session 隔离、Run 内稳定顺序、单一历史终态和最终结论兜底。
- 仅返回受控 artifact 展示元数据，阻断内部存储引用、路径、正文和 URL 外泄。
- 保持新建但尚未执行的前端本地 session 可用，并在刷新时合并后端已有会话，绝不把新窗口改写为其他 session。

**Non-Goals:**

- 不新增登录、访问令牌、访客身份或多租户鉴权；后续接入身份时在查询应用层添加 scope 校验。
- 不新增 artifact 下载、预览、正文读取、对象存储迁移或文件鉴权能力。
- 不重新执行 Agent、工具或 LLM；Replay 只读已记录事实。
- 不改变 Runtime Event v1 实时 SSE、legacy Printer、旧 `AiAgentController` 或既有 ReAct -> Summary 工作流。
- 不把历史数据伪装为正在流式传输；历史加载后直接完整渲染。

## Decisions

### 1. 新增只读 Runtime History Query Application Service

Controller 只负责参数校验、HTTP 响应和本地单用户 API 边界；它调用新的应用查询服务，而不直接查询 repository 或拼装 ledger entity。应用服务组合 `LedgerQueryService`、`ExecutionReplayService` 和历史展示装配器，提供：

- 最近 Session 摘要列表；
- 一个 Session 的摘要、Run 摘要和完整历史 Runtime Event v1；
- 一个 Run 的摘要和历史 Runtime Event v1。

选择应用层而非 Controller 组装，是为了将未来身份范围校验放在单一位置，也避免 API DTO 反向污染 ledger。当前只执行“本地单用户、按精确 sessionId 查询”的范围语义，不创建空的认证抽象。

### 2. 历史 API 与实时 API 使用同一 Runtime Event v1 合同

新增端点保持在现有命名空间：

```text
GET /api/v1/runtime-events/sessions?limit=20
GET /api/v1/runtime-events/sessions/{sessionId}
GET /api/v1/runtime-events/runs/{runId}
```

session detail 的 `replays` 和 run detail 的 `events` 都使用完整 Runtime Event v1，额外由 HTTP response 的 `historical=true` 标记其来源。历史事件不发送 SSE、不生成流式排队动画；其 `eventId` 使用稳定的 replay 事实标识，`sequence` 使用已投影的 Run 内顺序。

选择同一合同而非前端同时理解领域回放时间线，可避免历史 UI 分叉，也可复用现有事件去重、排序、artifact 脱敏和最终回答归并。历史事件的 envelope 字段从 Run/事实补齐：`sessionId`、`runId`、`requestId`、`agentId`、`schemaVersion=v1`、`occurredAt`。

### 3. 每个 Run 独立保存任务文本，不用 Session 最新问题回填

`LedgerRecordingService.recordRunStarted` 将 `AgentContext.query` 写入 Run 自身的 `ext.queryText`；`recordRunFinished` 更新运行终态时保留既有 ext，不能清空这个事实。查询 DTO 优先读取该字段。旧 Run 若无该字段，返回受控的空任务文本并标记 `dataIncomplete=true`，不得用 Session 的 `latestQueryText` 推测。

选择 ext 而不是新建数据库列，是因为该文本属于当前 Run 的展示事实，现有持久化已可靠保存 ext JSON，且不需要为本次单字段读取引入跨库 DDL 迁移。若将来需要按任务全文检索，再独立演进为一等索引字段。

### 4. 显式历史事件映射与终态收口

后端展示装配器按下列映射构造 DTO：

| Replay 事实 | 历史 Runtime Event v1 |
|---|---|
| `LLM_RESPONSE` | `LLM_RESPONSE` |
| `TOOL_RESULT` | `TOOL_RESULT` |
| `ARTIFACT` | `ARTIFACT_CREATED` |
| `FINAL_RESULT` | `RUN_COMPLETED` |
| `RUN_FAILURE` | `RUN_FAILED` |

Run 失败时，`RUN_FAILURE` 是唯一终态，装配器抑制该 Run 的 `FINAL_RESULT` 终态映射，避免同一 Run 同时完成和失败。Run 未失败但缺少可读最终结论时，基于 Run ledger summary 生成一个 `RUN_COMPLETED` fallback；若 summary 也缺失，使用受控的默认说明。这个策略吸收 master 的“结论兜底”，但不引入它的嵌套 `resultMap/messageType`。

### 5. Artifact 只经白名单 DTO 投影

历史 artifact payload 只允许：

```text
artifactId, reference, name, artifactType, mimeType,
size, summary, visibility, sourceToolInvocationId
```

`reference` 采用稳定的业务引用或 artifactId，绝不使用 `storageKey`、`storageRef`、下载 URL 或预览 URL。`visibility=VISIBLE` 的 artifact 即使暂不提供下载也允许显示；因此现有 replay projector 的“必须存在存储引用才可见”规则将被替换为显式可见性判断。选择白名单 DTO 而不是对 Map 黑名单过滤，可保证以后 ledger 新增存储字段时不会自动泄露。

### 6. 前端采用远端历史与本地未持久化会话合并策略

`RuntimeEventApiDataSource` 将把 `listSessions`、`getConversation`、`listRuns` 和 `getRunReplay` 改为 HTTP 调用并校验 response。`createSession` 继续在浏览器生成 UUID，因为空会话在首次 Run 之前没有必要写入 ledger；数据源保留这些本地 pending session，并在刷新列表时按 sessionId 与后端摘要合并。

后端只返回已有 Run 的 Session；当用户创建新窗口时，前端仍把新 UUID 原样传给 `POST /run`。因此不同窗口的 Run 从创建起就有独立 sessionId，历史 API 也只返回所请求 session 的 Run，不能因为列表合并而串会话。

### 7. 兼容与错误语义

不存在的 session 或 Run 返回明确的 404 业务响应；空的已存在 Session 返回空 Run/replay 列表。历史 response 失败时，前端保留当前已加载会话和实时连接，记录可见问题但不清空状态。旧接口和实时 SSE 不读取或依赖本次历史 DTO。

### 8. 回放内部模型使用强类型时间线，不保留动态 payload

审计发现，已有 `ReplayFactBundle` 实际承载的是已排序的单 Run 展示投影，而非原始运行事实；原始事实仍是 `ExecutionRunView` 中的 Run、LLM、Tool 与 Artifact ledger。其名称容易混淆边界，应更名为 `RunReplayTimeline`。

原有 `ReplayEvent.payload: Map<String, Object>` 虽然不直接透出 HTTP API，仍要求 `ReplayProjector`/工具投影器写入字符串键、`RuntimeReplayEventMapper` 再按相同字符串键读取。该内部动态协议会使字段拼写、类型变化和遗漏无法由编译器发现，也保留了将内部存储字段误塞入回放对象的扩展风险。

因此回放重建层保留，但收敛为固定形态的强类型条目：LLM 响应、工具结果、Artifact、完成结论、失败结论。每种条目明确拥有其展示所需字段；工具仍共用一个通用条目，未来只有出现稳定产品契约时才在展示投影中增加明确 `presentation`，不按工具名在前端猜测动态 JSON。`RuntimeReplayEventMapper` 只将这些条目转换为 Runtime Event v1，不再解释任意 Map。

选择保留这层而非让 ledger 直接输出 Runtime Event，是因为它仍负责有价值且与传输协议无关的领域工作：恢复 LLM/tool/artifact 的顺序和关联、处理 orphan tool、选择真实 artifact、构造终态和 fallback。前端继续只消费 Runtime Event v1，领域时间线不越过应用层或 HTTP 边界。

## Risks / Trade-offs

- [本地单用户 API 无身份验证] -> 当前仅用于本地单用户开发，查询职责集中在应用层；接入认证后先在该边界加入 session owner/tenant 校验，再向外部部署。
- [空 session 未持久化] -> 前端维护 pending session 并在合并时按 UUID 去重；首次 Run 成功开始后由既有 ledger 记录 Session。
- [历史 sequence 与当时 SSE sequence 不同] -> sequence 表示本次展示投影的稳定 Run 内顺序，不承诺与已结束 SSE 会话的 eventId/序号完全相同。
- [旧 ledger 可能缺少 response 或 summary] -> 映射器使用已有 responseSummary/observation 和最终结论 fallback，Run 标记 `dataIncomplete` 以便 UI 保持可读而不伪造事实。
- [旧 Run 缺少自身任务文本] -> 返回空任务和 `dataIncomplete=true`，绝不使用 Session 的 latestQueryText 错配到其他 Run；新 Run 开始后持续保存 `ext.queryText`。
- [artifact 暂不能打开] -> 先显示类型、名称、摘要和来源；下载/预览放到独立 artifact delivery change。

## Migration Plan

1. 增加历史 DTO、装配器与领域/应用测试，确认无 storage 引用外泄并收口失败 Run 终态。
2. 增加查询应用服务和三个只读 HTTP 端点；不改实时 `run` SSE 端点。
3. 替换前端数据源的历史内存占位，保留 pending session 合并逻辑并使用现有 `REPLAY_LOADED`。
4. 用已存在的真实 ReAct Session 完成“运行、刷新前端、选中该 session、重新查看 Run”的端到端验证。
5. 若需回滚，只移除新增 GET 路由和前端历史调用；ledger、实时 SSE 和 legacy 接口均不受影响。

## 实施补充：Run 输入事实提升为正式列

实现与真实数据库联调后确认，原始用户问题既服务于每轮用户气泡，也服务于 Run 审计、历史回放和后续按 Run 查询；它不应长期只是 `ext_json` 中的约定键。因此本变更将 `run_ledger.query_text` 作为权威字段：

- Run 启动时一次性写入；完成、失败和幂等重试只能保留已有值，不能以 Session 最新问题或后续上下文覆盖它。
- MyBatis 持久化读写该字段，历史 DTO 优先读取它；`ext_json.queryText` 仅作为升级前已有记录的只读兼容来源。
- 升级脚本仅将同一行中已存在的、合法 JSON 的 `ext_json.queryText` 回填到空的 `query_text`。缺失输入仍标识为 `dataIncomplete`，绝不根据 `session_ledger.latest_query_text` 或 LLM prompt 推测。
- 该字段不进入 Runtime Event / SSE，因为用户输入是 Run 的输入事实，而不是 Agent 的运行输出事件。

## Open Questions

- 无阻塞问题。artifact 下载/预览、取消 Run、登录后的 session ownership 均留给独立变更。
