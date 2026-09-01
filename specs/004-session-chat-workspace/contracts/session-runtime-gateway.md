# Session Runtime Gateway Contract

## Purpose

定义前端聊天式 Session 工作区和未来后端查询/SSE 适配之间的唯一数据边界。本版本实现 Demo 适配；不实现 Java Controller、SSE emitter 或 ledger/replay 服务改造。

## Data Source Capabilities

| Capability | Request | Response | UI use |
|------------|---------|----------|--------|
| `listSessions` | 无或分页游标 | `SessionSummary[]` | 左侧最近会话列表 |
| `createSession` | 可选初始标题 | `SessionSummary` | “新建对话”后立即切换 |
| `getConversation` | `sessionId` | `ConversationSnapshot` | 当前会话的历史消息与活动投影 |
| `listAgents` | 无 | `AgentSummary[]` | 输入框的 Agent 选择器 |
| `startRun` | `sessionId`、`agentId`、用户消息、受控选项 | `RunSummary` | 在会话中创建用户消息和进行中 Agent 段 |
| `subscribeRunEvents` | `runId` | 有序 `RuntimeEvent` 流 | 增量更新当前/非当前 Session 的消息投影 |

## ConversationSnapshot

```json
{
  "schemaVersion": "v1",
  "session": {
    "sessionId": "session-20260724-001",
    "title": "课程反馈行动建议",
    "updatedAt": "2026-07-24T09:30:00Z",
    "runCount": 3,
    "messageCount": 8
  },
  "messages": [
    {
      "messageId": "message-001",
      "sessionId": "session-20260724-001",
      "runId": "run-001",
      "kind": "USER",
      "status": "HISTORICAL",
      "content": "汇总本周课程反馈并给出行动建议。",
      "createdAt": "2026-07-24T09:20:00Z"
    }
  ]
}
```

## Event Requirements

未来 SSE 事件继续使用稳定的 `schemaVersion`、`eventId`、`sequence`、`sessionId`、`runId`、`requestId`、`agentId` 与受控 `payload`。前端投影器可依据这些字段更新相应 Session 的消息，绝不以到达时间或日志文字推断归属。

## Safety Rules

- `artifact.created` 只能包含名称、类型、摘要、大小、可见性和不透明引用；禁止 `storageRef`、`storageKey`、本地路径、下载 URL、预览 URL 和正文。
- 默认消息不得暴露 `eventId`、`runId`、`requestId` 或原始后端类名；它们仅可在未来受控诊断能力中使用。
- 数据源适配不得访问前端之外的数据库或本地 artifact storage；生产读取必须经后端受控 API / SSE。
- UI 不得通过正则、关键字或日志格式解析生成会话消息或活动关系。
