# Runtime Event v1 协议契约

## 范围

本契约定义后端运行输出对前端的稳定展示语义和 SSE 帧格式。它不定义 artifact 内容下载、前端 replay HTTP、token delta 或业务取消接口。

## 事件 envelope

```json
{
  "schemaVersion": "v1",
  "eventId": "evt-01J...",
  "sequence": 3,
  "eventType": "TOOL_RESULT",
  "occurredAt": "2026-07-24T14:10:15.125Z",
  "sessionId": "session-001",
  "runId": "run-001",
  "requestId": "request-001",
  "agentId": "research-agent",
  "payload": {
    "toolInvocationId": "tool-invocation-001",
    "toolCallId": "call-001",
    "parentLlmInvocationId": "llm-invocation-001",
    "stepNo": 1,
    "toolName": "web_search",
    "status": "SUCCEEDED",
    "association": "PERSISTED",
    "argumentsSummary": "query=...",
    "observation": "找到 3 条可用结果",
    "artifactIds": ["artifact-001"]
  }
}
```

## SSE 传输

新入口使用 `text/event-stream; charset=UTF-8`。每个业务事件使用标准 SSE 字段：

```text
id: evt-01J...
event: runtime-event
data: {"schemaVersion":"v1",...}

```

心跳使用 SSE comment，固定不包含 JSON、`eventId` 或 `sequence`：

```text
: heartbeat 2026-07-24T14:10:30Z

```

客户端必须把 `data` 解析为 RuntimeEvent v1，并以 `eventId` 去重、以 `sequence` 排序。客户端不得将心跳当业务事件。

## payload 映射

### RUN_STARTED

```json
{ "status": "RUNNING", "task": "用户提交的任务" }
```

### RUN_STATUS

```json
{ "status": "RUNNING", "message": "正在执行第 2 步" }
```

`RUN_STATUS` 是瞬态展示信息；后续 replay 可以不逐字复现其 message，但不能用它替代已落账事实。

### LLM_RESPONSE

```json
{
  "llmInvocationId": "llm-invocation-001",
  "stepNo": 1,
  "model": "gpt-5",
  "scene": "react_think",
  "text": "下一步应调用工具查询。"
}
```

### TOOL_RESULT

```json
{
  "toolInvocationId": "tool-invocation-001",
  "toolName": "web_search",
  "status": "FAILED",
  "argumentsSummary": "query=...",
  "observation": "服务暂不可用，请稍后重试。",
  "errorCode": "UPSTREAM_UNAVAILABLE",
  "errorMessage": "search service returned 503"
}
```

`observation` 必须保留足以理解 Agent 下一步决策的高信息密度内容，不得简化为“成功”或“失败”。

### ARTIFACT_CREATED

```json
{
  "artifactId": "artifact-001",
  "reference": "artifact:report-20260724",
  "name": "分析报告.pdf",
  "artifactType": "file",
  "mimeType": "application/pdf",
  "size": 1024,
  "summary": "包含市场分析结论",
  "visibility": "VISIBLE",
  "sourceToolInvocationId": "tool-invocation-001"
}
```

禁止字段：`storageRef`、`storageKey`、`path`、`localPath`、`downloadUrl`、`previewUrl`、`content`，以及任何等价的内部存储或正文信息。

### RUN_COMPLETED / RUN_FAILED

```json
{ "status": "COMPLETED", "summary": "已完成分析", "artifactIds": ["artifact-001"], "artifactSelection": "explicit" }
```

```json
{ "status": "FAILED", "errorCode": "MODEL_TIMEOUT", "errorMessage": "模型调用超时" }
```

每个 Run 最多一个终态事件。终态发布后，发布器忽略后续非终态业务事件；重复终态也被忽略并记录诊断日志。

## 生命周期和失败语义

| 场景 | 传输处理 | Run 语义 |
|---|---|---|
| 单个订阅发送失败 | 关闭并移除该订阅，其他订阅继续 | 不改变 Run。 |
| SSE completion/timeout/error | 幂等关闭订阅、取消心跳、释放会话资源 | 不伪造 `RUN_FAILED`。 |
| 事件发布映射或发送失败 | 记录诊断，继续 Agent / ledger 主链路 | fail-open。 |
| Run 业务异常 | 先写入 Run FAILED ledger，再发布 `RUN_FAILED` | Run 失败。 |
| 业务取消 | 不属于本协议本期范围 | 后续独立定义状态、权限和任务句柄。 |

## 演进规则

- 已发布事件类型的字段语义不可修改；可增加客户端可忽略的可选字段。
- 新事件类型只能在客户端具备兼容处理后启用。
- 任何 envelope 或既有字段的破坏性变化必须升级 `schemaVersion`。
- 旧 `/api/v1/agent/auto_agent` 的 `{eventType,payload}` 不属于 RuntimeEvent v1，继续作为 legacy API 维护。
