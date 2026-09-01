# Data Model: Session Chat Workspace

## SessionSummary

用户可见的会话导航项。

| 字段 | 含义 | 规则 |
|------|------|------|
| `sessionId` | 会话稳定标识 | 不向默认 UI 突出展示 |
| `title` | 会话标题 | 新会话使用可读默认标题；首条用户消息后可更新为摘要标题 |
| `updatedAt` | 最近活动时间 | 用于侧边栏降序排序 |
| `runCount` | 本会话 Run 数量 | 可用于内部状态，不作为默认用户阅读重点 |
| `messageCount` | 会话消息数 | 用于空会话与加载状态判断 |

## ConversationMessage

当前 Session 中按显示顺序排列的用户可读内容。

| 字段 | 含义 | 规则 |
|------|------|------|
| `messageId` | 稳定消息标识 | 用作渲染 key 和去重键 |
| `sessionId` | 所属 Session | 切换 Session 时严格隔离 |
| `runId` | 来源 Run，可选 | 用户消息在 Run 创建前可为空；不默认展示 |
| `kind` | `USER`、`AGENT`、`ACTIVITY`、`SYSTEM`、`ERROR` | 决定对话语义和可见层级 |
| `status` | `PENDING`、`STREAMING`、`COMPLETED`、`FAILED`、`HISTORICAL` | 历史与实时状态不可混淆 |
| `content` | 用户可见的受控文本或 Markdown | 不允许由日志解析生成 |
| `createdAt` | 显示时间 | 与结构化顺序共同决定稳定排序 |
| `activities` | 可选活动步骤 | 默认收起，仅包含允许展示的摘要与元信息 |

## ConversationActivity

一条 Agent 消息内的可理解运行步骤。

| 字段 | 含义 | 规则 |
|------|------|------|
| `activityId` | 稳定步骤标识 | 用于去重和展开状态 |
| `kind` | `THINKING`、`TOOL`、`ARTIFACT`、`STATUS` | 不是后端事件类型的直接展示 |
| `label` | 用户可理解标题 | 例如“正在分析”“已查询课程反馈” |
| `summary` | 受控短摘要 | 默认可见，不包含路径、storage key 或原始 ID |
| `detail` | 可选受控详情 | 用户展开后显示；仍禁止 artifact 正文与本地路径 |
| `state` | `RUNNING`、`SUCCEEDED`、`FAILED` | 仅表示这一步的状态 |

## Relationship And State Rules

```text
SessionSummary 1 --- * ConversationMessage
SessionSummary 1 --- * RunSummary
RunSummary 1 --- * RuntimeEvent
RunSummary 1 --- * ConversationMessage (one or more projected segments)
ConversationMessage 1 --- * ConversationActivity
```

- 一个用户消息创建一个 Run 后，消息与 Run 通过 `runId` 关联；Run 事件只能向同一 Session 的消息流追加或更新。
- 事件先按 `sequence` 去重和排序，再转换为活动步骤；终态 Run 不接受普通事件改写为实时状态。
- 会话切换只改变当前可见 `sessionId`，不得清空其他 Session 的消息、活动步骤或订阅状态。
- 新会话在创建后即具有可用输入状态；没有 Run 不得生成虚假的活动步骤。
- 历史 Run 的投影全部标记为 `HISTORICAL`，不会显示为等待或流式执行。
