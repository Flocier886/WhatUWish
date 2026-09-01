# Runtime Stream v1 前端联调契约

## 目标

本契约定义浏览器提交一次 Agent Run 并消费既有 Runtime Event v1 的边界。它不定义 Replay、历史查询、artifact 下载或预览。

## 启动运行

```http
POST /api/v1/runtime-events/run
Content-Type: application/json
Accept: text/event-stream
```

请求体沿用 `AutoAgentRequestDTO`：

```json
{
  "aiAgentId": "string",
  "message": "string",
  "sessionId": "string",
  "maxStep": 6
}
```

成功响应必须：

- 使用 `Content-Type: text/event-stream; charset=UTF-8`；
- 使用 `Cache-Control: no-cache`；
- 暴露 `X-Run-Id` 和 `X-Request-Id` 响应头；
- 在本次响应体内只输出此 `runId` 的 Runtime Event v1 和 SSE 注释 heartbeat；
- 在 `RUN_COMPLETED` 或 `RUN_FAILED` 后结束响应体。

`X-Run-Id` 与 `X-Request-Id` 必须非空，且与后续每个有效事件的同名字段一致。浏览器从响应头读到二者后建立 Run，再读取响应体。

## SSE 帧

事件帧格式：

```text
id: <eventId>
event: runtime-event
data: <RuntimeEvent JSON>

```

Heartbeat 是以 `:` 开头的 SSE 注释帧，客户端必须忽略，不作为业务事件绘制。

客户端必须支持 CRLF 和 LF 行尾、被分割在多个网络 chunk 中的数据帧，以及一个 chunk 包含多帧的情况。

## RuntimeEvent 验证

客户端仅接受：

- `schemaVersion === "v1"`；
- `eventId`、`sessionId`、`runId`、`requestId`、`agentId` 非空；
- `sequence >= 1`；
- `eventType` 属于当前七种枚举；
- event 的 `runId`、`requestId`、`sessionId`、`agentId` 与连接关联信息一致。

无效事件不会中断已显示内容，但必须形成数据完整性问题。重复 `eventId` 必须忽略；同 sequence 的不同事件不能覆盖已确认事件。

## Agent 查询

```http
GET /api/v1/runtime-events/agents
Accept: application/json
```

前端将 `data` 中的 Agent 映射为选择器所需的 `agentId`、名称、描述、策略和可用性。后端返回的响应码非成功时，应视作 Agent 列表不可用，而不是显示 demo Agent 为正式数据。

## 安全边界

`ARTIFACT_CREATED` 只允许使用：`artifactId`、`reference`、`name`、`artifactType`、`mimeType`、`size`、`summary`、`visibility`、`sourceToolInvocationId`。客户端必须忽略任何其他字段，尤其是 `storageRef`、`storageKey`、路径、正文、下载 URL 与预览 URL。
# Runtime Agent Directory

`GET /api/v1/runtime-events/agents` returns the runtime-owned, database-independent Agent catalog used by this feature. It is not a projection of the legacy `ai_agent` table.

```json
{
  "code": "0000",
  "data": [{
    "agentId": "react-runtime",
    "displayName": "ReAct Runtime",
    "description": "Executes the current ReAct workflow with tool, ledger, and artifact capabilities.",
    "runtimeKind": "REACT",
    "available": true
  }]
}
```

The client MUST submit `react-runtime` as `aiAgentId` when testing the current ReAct Runtime. It MUST NOT use the legacy `/api/v1/agent/query_available_agents` endpoint for Runtime Event execution.
