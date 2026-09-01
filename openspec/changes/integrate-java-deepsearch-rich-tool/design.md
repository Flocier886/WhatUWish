## 边界

Python 继续拥有 DeepSearch 的工作流、LLM、Prompt、研究质量控制、搜索抓取、artifact 物理写入和
领域 SSE。Java 不要求 Python 生成 Java 的 Ledger、Replay 或前端对象。

Java 拥有 Tool Invocation 身份、最终工具事实、ReAct observation 和 Runtime Event。Python 的
`executionId` 仅作为上游关联信息；本项目的主关联身份始终是 Java `toolInvocationId`。

## 运行链路

```text
ReActAgent
  -> RichToolRunner
       -> DeepSearchTool
            -> startToolInvocation(RUNNING)
            -> HttpDeepSearchStreamClient
                 -> progress / artifact / error (本阶段仅受控读取)
                 -> result
            -> finishToolInvocation(SUCCEEDED / PARTIAL_SUCCESS / FAILED)
            -> TOOL_RESULT Runtime Event
            -> ToolExecutionResult.llmObservation
       -> DefaultToolRunner (所有普通工具)
```

`RichToolRunner` 只做工具类型分流。`DeepSearchTool` 不调用 `DefaultToolRunner`，因此不会触发其
“工具结束后一次性登记 artifact”的普通工具流程。

## Tool Invocation 生命周期

`LedgerRecordingService` 增加通用的 `startToolInvocation` 与 `finishToolInvocation`：

1. 开始方法根据 ReAct 的 tool call、run、session、request、LLM invocation 和 dispatch order
   创建 `RUNNING` 实体并持久化。
2. 结束方法只更新该实体的终态字段、最终受控结果、observation、耗时和错误信息；不新增第二条调用事实。
3. `LedgerFactService` 在结束持久化成功后才映射和发布 `TOOL_RESULT`。

本阶段不发布 Python 中间事件，因此不会伪造尚未进入 Ledger 的实时展示事实。

## 流协议与失败语义

HTTP 客户端只接受 Python Rich API 的 SSE：`progress`、`artifact`、`error`、`result`。它要求：

- 每条领域事件包含 `schemaVersion`、`eventId`、`executionId`、正数 `sequence`、`phase`、`status`、
  `occurredAt`、`summary` 和受控 `data`。
- 流必须以一个 `result` 结束；HTTP 非成功、非法 JSON、未知 SSE 类型、重复/倒退 sequence、断流未收到
  result 都视为 transport/protocol failure。
- `error` 是 Python 已声明的领域事件，允许后续跟随失败 `result`；它本身不提前结束 Java 调用。

最终 observation 只包含研究状态、摘要、来源/证据数量、限制、停止原因和 artifact 引用；不得携带
Prompt、原始模型响应、token、密钥、网页全文、内部绝对路径或整个 SSE payload。

## 后续阶段预留

后续 Progress / Artifact 阶段会以 Java 已创建的 `toolInvocationId` 将 Python `eventId` 与 `sequence`
写入 `ToolProgressLedger` / `ArtifactLedger`，然后再发 `TOOL_PROGRESS` / `ARTIFACT_CREATED`。本阶段不使用
内存事件或最终 structured output 替代这些未来的事实表。
