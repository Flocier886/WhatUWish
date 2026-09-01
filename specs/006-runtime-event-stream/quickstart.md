# Runtime Event Stream 验证指引

## 前置条件

- 已配置可执行的 Agent、LLM 和至少一个工具。
- ledger 数据库可写，应用能够连接到数据库。
- 使用 Java 17 构建；不要将现有 `JAVA_HOME` 假设为可用，运行前确认 `java -version`。

## 静态验证

```powershell
mvn -pl ai-agent-station-study-domain,ai-agent-station-study-case,ai-agent-station-study-trigger -am test
```

预期：RuntimeEvent v1 的模型、sequence、终态保护、artifact 白名单、SSE 帧和断连清理测试通过；旧 `AgentSessionStream` 相关测试仍通过。

## 真实运行验证

1. 启动应用，调用新的 v1 运行输出入口并保持 SSE 连接。
2. 运行一个会产生 LLM 调用、工具 observation、artifact 和最终答案的 ReAct 任务。
3. 校验接收的每一个业务事件：`schemaVersion=v1`、全部关联 ID 非空、同一 Run 的 `sequence` 从 1 起严格递增，且 `eventId` 无重复。
4. 校验事件链至少包含：`RUN_STARTED`、`LLM_RESPONSE`、`TOOL_RESULT`、`ARTIFACT_CREATED` 和一个唯一的 `RUN_COMPLETED`；失败任务以唯一 `RUN_FAILED` 终结。
5. 检查 artifact payload，确认不含 `storageRef`、`storageKey`、路径、下载/预览 URL 或正文。
6. 在长时间模型/工具调用期间观察 SSE comment 心跳；关闭浏览器连接后，服务端应释放该订阅且不新增虚假的 `RUN_FAILED`。Run 若正常结束，应仍能在 ledger 查询中看到真实终态。
7. 单独调用旧 `/api/v1/agent/auto_agent`，确认仍接收旧 `{eventType,payload}` 帧且没有重复执行任务。

## 后续 replay 验证准备

当 replay API 实现后，选取上述 Run 的 ledger 事实投影为 RuntimeEvent v1。将投影事件按 sequence 送入 `frontend/src/domain/runtime/event-reducer.ts`，结果应与实时事件的 Run 状态、工具活动、artifact 索引和终态一致。
