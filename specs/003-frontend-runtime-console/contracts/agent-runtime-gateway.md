# Agent Runtime Gateway Contract v1

## 目的与范围

本契约定义浏览器运行控制台与其数据源之间的稳定边界。首版由 `DemoRuntimeDataSource` 完整实现；未来的后端 HTTP/SSE 适配器必须实现相同语义。本文不是本次 Java 后端改造的授权，也不要求当前 `/api/v1/agent/auto_agent` 立即满足该协议。

浏览器只能调用受控 gateway。禁止直接查询 ledger 数据库、Repository、本地 artifact storage，或根据日志文本、时间字符串、旧 `eventType/payload` 猜测运行关系。

## 前端 gateway 接口

```ts
interface RuntimeDataSource {
  listAgents(): Promise<AgentSummary[]>;
  startRun(command: StartRunCommand): Promise<RunSummary>;
  subscribeRunEvents(
    runId: string,
    listener: (event: RuntimeEvent) => void,
    signal: AbortSignal,
  ): Promise<void>;
  listRuns(sessionId: string): Promise<RunSummary[]>;
  getRunReplay(runId: string): Promise<RunReplay>;
}
```

`DemoRuntimeDataSource` 使用演示数据模拟延迟、乱序抵达、重复事件和失败；UI 不得通过类型判断数据源实现。

## 命令与视图

### StartRunCommand

```json
{
  "agentId": "research-react-agent",
  "sessionId": "session-20260723-001",
  "task": "整理本周课程反馈并给出三项改进建议",
  "maxStep": 8
}
```

约束：`agentId`、`sessionId`、`task` 非空；`task` 去除首尾空格后必须有内容；`maxStep` 为可选正整数。`startRun` 返回的 `runId`、`requestId`、`sessionId` 和 `agentId` 必须可用于实时订阅和历史回放。

### RunReplay

```json
{
  "run": {
    "runId": "run-001",
    "sessionId": "session-20260723-001",
    "requestId": "request-001",
    "agentId": "research-react-agent",
    "status": "COMPLETED",
    "startedAt": "2026-07-23T10:00:00Z",
    "finishedAt": "2026-07-23T10:00:08Z",
    "summary": "已完成课程反馈整理。"
  },
  "events": []
}
```

历史回放必须返回完整、去重后、按 `sequence` 排列的事件集合。它是只读视图，绝不重新执行模型或工具。

## RuntimeEvent envelope

实时 SSE 和 `RunReplay.events` 使用同一核心结构。

```json
{
  "schemaVersion": "v1",
  "eventId": "evt-run-001-003",
  "sequence": 3,
  "eventType": "tool.result",
  "occurredAt": "2026-07-23T10:00:03Z",
  "sessionId": "session-20260723-001",
  "runId": "run-001",
  "requestId": "request-001",
  "agentId": "research-react-agent",
  "payload": {}
}
```

必需约束：

- `schemaVersion` 当前固定为 `v1`；破坏性演进必须使用新版本。
- `eventId` 在全局唯一，供客户端幂等去重。
- `sequence` 在同一 Run 中严格递增，且是唯一排序依据。
- `sessionId`、`runId`、`requestId`、`agentId` 每次都显式下发。
- `occurredAt` 为 ISO-8601 UTC 时间，仅供显示。
- 流关闭前必须收到 `run.completed` 或 `run.failed`；连接异常不能被解释为完成。

## 事件类型与 payload 白名单

| `eventType` | payload | 安全规则 |
|-------------|---------|----------|
| `run.started` | `status`, `task` | `status=RUNNING`；任务采用展示预算。 |
| `run.status` | `status`, `message?` | 仅非终态提示。 |
| `llm.response` | `llmInvocationId`, `stepNo?`, `model?`, `scene?`, `text` | 不下发 prompt、完整 request payload 或未过滤模型 metadata。 |
| `tool.result` | `toolInvocationId`, `toolCallId?`, `parentLlmInvocationId?`, `stepNo?`, `toolName`, `status`, `association?`, `argumentsSummary?`, `observation`, `errorCode?`, `errorMessage?`, `artifactIds?` | `observation` 保留支持下一步决策的关键内容；参数和错误必须白名单及长度限制。 |
| `artifact.created` | `artifactId`, `reference`, `name`, `artifactType`, `mimeType?`, `size?`, `summary?`, `sourceToolInvocationId?`, `visibility` | 不得包含正文、`storageRef`、`storageKey`、本地路径、下载/预览 URL。 |
| `run.completed` | `status`, `summary`, `artifactIds?`, `artifactSelection?` | `status=COMPLETED`，是正常终态。 |
| `run.failed` | `status`, `errorCode?`, `errorMessage` | `status=FAILED`，是失败终态。 |

## 推荐的未来 HTTP/SSE 映射

以下路径是未来 `HttpRuntimeDataSource` / `SseRuntimeDataSource` 的建议形状，不在本次实现：

| 操作 | 推荐传输 | 说明 |
|------|----------|------|
| `listAgents` | `GET /api/v1/agent/runtime/agents` | 返回 `AgentSummary[]`。现有 Agent 列表可由后端适配。 |
| `startRun` | `POST /api/v1/agent/runtime/runs` | 返回初始 `RunSummary`，包含服务端生成的 `runId` 与 `requestId`。 |
| `subscribeRunEvents` | `GET /api/v1/agent/runtime/runs/{runId}/events`（SSE） | 每个 SSE `data` 是一个完整 `RuntimeEvent` JSON；不要求前端手工按换行拼接 JSON。 |
| `listRuns` | `GET /api/v1/agent/runtime/sessions/{sessionId}/runs` | 返回安全的 `RunSummary[]`。 |
| `getRunReplay` | `GET /api/v1/agent/runtime/runs/{runId}/replay` | 返回 `RunReplay`，投影自 ledger/replay 的只读事实。 |

后端实现应由 Controller/Application DTO adapter 消费 `ExecutionLedgerReadService`、`ExecutionReplayService` 和 Run 生命周期事实。不得把 `ExecutionLedgerView`、`ReplayFactBundle` 或 `ReplayEvent` 原样暴露给浏览器：它们是领域模型，且当前 artifact 投影可能含 storage 引用，必须二次安全适配。

## 当前旧输出的兼容处置

当前 `ResponseBodyEmitterAgentSessionStream` 下发的是 `{eventType,payload}`，其中 printer `eventType` 可任意，`AutoAgentExecuteResultEntity` 也不带 `runId`、`requestId` 和稳定 sequence。该输出只可在未来后端适配层中作为临时输入，不能由控制台组件直接解析，更不能作为历史回放来源。
