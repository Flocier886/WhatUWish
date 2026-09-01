# 数据模型：Runtime Event v1

## RuntimeEvent

| 字段 | 类型 | 规则 |
|---|---|---|
| `schemaVersion` | string | 固定为 `v1`；破坏性修改才创建新版本。 |
| `eventId` | string | Run 内唯一且可用于重复传输去重。 |
| `sequence` | positive integer | 同一 `runId` 内从 1 连续、单调递增；心跳不占用。 |
| `eventType` | enum | `RUN_STARTED`、`RUN_STATUS`、`LLM_RESPONSE`、`TOOL_RESULT`、`ARTIFACT_CREATED`、`RUN_COMPLETED`、`RUN_FAILED`。 |
| `occurredAt` | ISO-8601 instant | 事实确认或状态产生的服务器时间。 |
| `sessionId` / `runId` / `requestId` / `agentId` | string | 均为非空稳定关联字段。 |
| `payload` | typed object | 必须符合 `eventType` 的白名单结构。 |

## 事件 payload

| Event type | 必填字段 | 可选字段 | 事实来源 |
|---|---|---|---|
| `RUN_STARTED` | `status=RUNNING`, `task` | - | Run ledger 成功创建。 |
| `RUN_STATUS` | `status` | `message` | 明确的运行态状态，不作为 replay 事实替代物。 |
| `LLM_RESPONSE` | `llmInvocationId`, `text` | `stepNo`, `model`, `scene` | LLM invocation ledger 成功写入。 |
| `TOOL_RESULT` | `toolInvocationId`, `toolName`, `status`, `observation` | 工具调用、LLM、step、参数摘要、错误、artifact ID 关联 | Tool invocation ledger 成功写入。 |
| `ARTIFACT_CREATED` | `artifactId`, `reference`, `name`, `artifactType`, `visibility` | MIME、大小、摘要、源工具调用 | Artifact ledger 成功写入。 |
| `RUN_COMPLETED` | `status=COMPLETED`, `summary` | artifact ID 列表和选择来源 | Run ledger 成功终结。 |
| `RUN_FAILED` | `status=FAILED`, `errorMessage` | `errorCode` | Run ledger 成功终结为失败。 |

## RuntimeEventPublishScope

| 字段 | 含义 |
|---|---|
| `sessionId`、`runId`、`requestId`、`agentId` | 新事件 envelope 的固定身份。 |
| `AtomicLong nextSequence` | 仅用于当前实时 Run 的顺序分配。 |
| `terminal` | 防止一个 Run 产生多个终态或终态后的过程事件。 |
| `subscribers` | 当前 SSE 订阅集合；发送失败只移除该订阅。 |

## RuntimeEventStreamSubscription

| 状态 | 允许动作 | 说明 |
|---|---|---|
| `OPEN` | 发送事件、发送心跳 | 新订阅初始状态。 |
| `CLOSED` | 无 | completion、timeout、error 或主动取消订阅后进入；关闭必须幂等。 |

## 关系与边界

```text
Run ledger (1) -------- (N) RuntimeEvent
Llm invocation ledger - (1) LLM_RESPONSE
Tool invocation ledger - (1) TOOL_RESULT
Artifact ledger -------- (1) ARTIFACT_CREATED
SSE subscription ------- (N) RuntimeEvent delivery
```

RuntimeEvent 不是新的数据库聚合，也不修改 LLM observation、memory 或 artifact storage。实时 publisher 的事件只服务当前订阅；后续 replay 按 ledger 重新投影等价事件。
