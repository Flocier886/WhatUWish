# Phase 1 Data Model: Agent 运行控制台前端

## 1. AgentSummary

用于任务提交前的可用 Agent 目录，不携带 Agent 内部配置。

| 字段 | 类型 | 规则 |
|------|------|------|
| `agentId` | string | 非空、稳定；用于提交 Run 与关联展示。 |
| `name` | string | 非空，展示名称。 |
| `description` | string | 可选、受长度预算限制。 |
| `strategy` | `REACT` / `LEGACY` | `REACT` 是主体验；`LEGACY` 仅显示兼容标识。 |
| `availability` | `AVAILABLE` / `UNAVAILABLE` | 仅 `AVAILABLE` 可提交。 |

## 2. SessionSummary

同一连续工作上下文的浏览器视图容器。

| 字段 | 类型 | 规则 |
|------|------|------|
| `sessionId` | string | 非空、稳定；关联多个 Run。 |
| `title` | string | 由首个任务或受控摘要生成，可编辑能力不在首版范围。 |
| `updatedAt` | ISO-8601 timestamp | 用于 session 列表排序。 |
| `runCount` | number | 非负整数。 |

## 3. RunSummary

一次任务执行的安全头信息，既用于实时当前 Run，也用于历史列表。

| 字段 | 类型 | 规则 |
|------|------|------|
| `runId` | string | 非空、稳定；所有事件的归属键。 |
| `sessionId` | string | 必须关联已知 Session。 |
| `requestId` | string | 非空；本次客户端请求的关联键。 |
| `agentId` | string | 必须关联 Agent。 |
| `task` | string | 显示提交时任务，受长度预算限制。 |
| `status` | `QUEUED` / `CONNECTING` / `RUNNING` / `COMPLETED` / `FAILED` / `DISCONNECTED` | 有且仅有一个状态。 |
| `startedAt` | ISO-8601 timestamp | 运行开始后必填。 |
| `finishedAt` | ISO-8601 timestamp | `COMPLETED` 或 `FAILED` 时必填。 |
| `summary` | string | 终态可选最终结论；不得代替事件时间线。 |
| `error` | `RunError` | 失败或断连时可选。 |

### 状态转换

```text
QUEUED -> CONNECTING -> RUNNING -> COMPLETED
                              \-> FAILED
CONNECTING / RUNNING -> DISCONNECTED
DISCONNECTED -> RUNNING             (重连成功且后端仍在运行)
```

`COMPLETED` 和 `FAILED` 是终态。终态后不能被普通事件改写；重复终态事件必须以 `eventId` 幂等处理。

## 4. RuntimeEvent

实时事件与历史回放共用的前端时间线实体。

| 字段 | 类型 | 规则 |
|------|------|------|
| `schemaVersion` | literal `v1` | 非空；未知版本进入数据不完整状态。 |
| `eventId` | string | 全局唯一，用于去重。 |
| `sequence` | number | 同一 `runId` 内从 1 起严格递增；展示唯一排序依据。 |
| `eventType` | `RUN_STARTED` / `RUN_STATUS` / `LLM_RESPONSE` / `TOOL_RESULT` / `ARTIFACT_CREATED` / `RUN_COMPLETED` / `RUN_FAILED` | 决定时间线节点、图标和详情组件。 |
| `occurredAt` | ISO-8601 timestamp | 展示辅助时间，不能替代 `sequence` 排序。 |
| `sessionId` / `runId` / `requestId` / `agentId` | string | 均为明确关联字段；不得从文本推断。 |
| `payload` | discriminated object | 必须符合 `eventType` 对应 payload。 |

### 事件 payload

| `eventType` | 必需 payload | 展示用途 |
|-------------|--------------|----------|
| `RUN_STARTED` | `status`, `task` | 建立当前 Run。 |
| `RUN_STATUS` | `status`, `message?` | 非终态状态提示。 |
| `LLM_RESPONSE` | `llmInvocationId`, `stepNo?`, `model?`, `scene?`, `text` | 可折叠模型响应。 |
| `TOOL_RESULT` | `toolInvocationId`, `toolName`, `status`, `observation`, `association?`, `argumentsSummary?`, `error?`, `artifactIds?` | 工具执行与支持决策的 observation。 |
| `ARTIFACT_CREATED` | `artifactId`, `name`, `artifactType`, `mimeType?`, `size?`, `summary?`, `visibility` | 真实产物元信息，不含正文或存储路径。 |
| `RUN_COMPLETED` | `status`, `summary`, `artifactIds?`, `artifactSelection?` | 最终结论与选中的 artifact 引用。 |
| `RUN_FAILED` | `status`, `errorCode?`, `errorMessage` | 清楚的失败终态。 |

## 5. ArtifactReference

运行所产生的可复用产物的前端安全视图。

| 字段 | 类型 | 规则 |
|------|------|------|
| `artifactId` | string | 非空，稳定。 |
| `reference` | string | 不透明的稳定引用，可展示、不可解释为路径。 |
| `name` / `artifactType` | string | 可读名称与类型。 |
| `mimeType` / `size` / `summary` | optional | 仅展示元信息。 |
| `visibility` | `VISIBLE` / `RESTRICTED` | `RESTRICTED` 显示不可访问提示。 |

禁止字段：`storageRef`、`storageKey`、本地路径、下载 URL、预览 URL、artifact 全文和未经白名单处理的 metadata。

## 6. RuntimeConsoleState

前端 reducer 的单一状态树。

| 字段 | 职责 |
|------|------|
| `agents` / `agentsLoadState` | 可用 Agent 目录和加载结果。 |
| `activeSessionId` / `selectedRunId` | 当前工作范围与详情目标。 |
| `runsById` / `runIdsBySession` | 以显式 ID 索引历史和当前 Run，防止跨 Run 混写。 |
| `eventsByRunId` | 每个 Run 的 `eventId` 去重集合与 sequence 有序列表。 |
| `artifactsById` | artifact 元数据索引，避免普通输出被当作产物。 |
| `streamState` | 当前订阅、断连、重连和错误状态。 |
| `ui` | 展开事件、移动端导航/详情 Sheet、筛选等纯 UI 状态。 |

### 归并规则

1. 拒绝 `schemaVersion` 不支持、关联 ID 缺失或 `sequence < 1` 的事件，并将 Run 标记为数据不完整。
2. 同一 `eventId` 只应用一次；不同 ID 且相同 sequence 保留先到的有效事件并记录诊断状态。
3. 所有有效事件按 `sequence` 升序，`occurredAt` 仅作为次级展示信息。
4. 只允许 `RUN_COMPLETED` 和 `RUN_FAILED` 写入相应终态；普通事件不能将终态恢复为运行中。
5. `ARTIFACT_CREATED` 只写入安全的 `ArtifactReference`；任何禁止字段一律丢弃。
