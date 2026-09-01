# 修复 Run Ledger 生命周期单一所有权任务拆解

## 进度

- [x] 1. 审计现有 run 生命周期写入点
- [x] 2. 明确并落地 domain workflow 作为生命周期 owner
- [x] 3. 将 `recordRunFinished` 调整为幂等
- [x] 4. 补齐 session 统计重算能力
- [x] 5. 补充单元测试和链路回归

## 1. 审计现有 run 生命周期写入点

- [x] 搜索所有 `recordRunStarted(...)` 调用点。
- [x] 搜索所有 `recordRunFinished(...)` 调用点。
- [x] 标记每条执行路径的 owner：
  - [x] ReAct application 入口
  - [x] ReAct domain workflow
  - [x] Workflow application 入口
  - [x] Fixed domain strategy
  - [x] Auto domain strategy
  - [x] Flow domain strategy
- [x] 确认同一执行路径是否存在双层 start / finish。
- [x] 在代码注释或测试命名中明确“domain strategy owns run lifecycle”的约定。

## 2. 明确并落地 domain workflow 作为生命周期 owner

- [x] 调整 application 层 `ReactAgentExecuteStrategy`：
  - [x] 保留 `AgentContext` 构造。
  - [x] 保留 `runId / requestId / traceId / sessionId` 设置。
  - [x] 保留 stream / printer / resultWriter 绑定。
  - [x] 移除 `recordRunStarted(...)` 调用。
  - [x] 移除成功路径 `recordRunFinished(...)` 调用。
  - [x] 移除异常路径 `recordRunFinished(...)` 调用。
  - [x] 保留入口日志与异常透传。
- [x] 确认 domain 层 `ReactAgentWorkflowExecuteStrategy`：
  - [x] 继续在 `prepareLedgerContext(...)` 后 start run。
  - [x] 成功路径 finish `COMPLETED`。
  - [x] 失败路径 finish `FAILED`。
  - [x] memoryPrompt 构建顺序不变。
- [x] 检查 `WorkflowAgentExecuteStrategy` 是否存在类似 application/domain 双写。
- [x] 对没有双写的 domain 策略保持现状，避免不必要重构。

## 3. 将 `recordRunFinished` 调整为幂等

- [x] 在 `LedgerRecordingService.recordRunFinished(...)` 中读取 run 的旧状态。
- [x] 定义或封装终态判断：
  - [x] `COMPLETED`
  - [x] `FAILED`
  - [x] `ERROR`
  - [x] `CANCELLED`
- [x] 保证重复 finish 同一终态时不会重复增加 session 统计。
- [x] 保证终态转换时 session 统计不会漂移。
- [x] 保留 run 记录更新能力：
  - [x] `status`
  - [x] `summary`
  - [x] `errorCode`
  - [x] `errorMessage`
  - [x] `finishedAt`
  - [x] `updatedAt`
  - [x] `ext`
- [x] 保持 ledger 写入异常不破坏主业务链路的现有原则。

## 4. 补齐 session 统计重算能力

- [x] 新增或复用 repository 查询能力，按 `sessionId` 统计 run：
  - [x] run 总数
  - [x] completed 数
  - [x] failed/error/cancelled 数
- [x] 新增领域对象或简单值对象承载统计结果，例如 `RunLedgerStats`。
- [x] 为 MySQL repository 补齐统计查询。
- [x] 为 in-memory repository 补齐同等统计能力。
- [x] 在 `touchSessionOnRunFinish(...)` 中使用统计结果更新 session。
- [x] 确认 `latestRequestId / latestSummaryText / lastActiveAt / status` 更新语义仍符合预期。
- [x] 避免只靠 `+1` 维护 finished / failed 计数。

## 5. 补充单元测试和链路回归

- [x] 新增或更新 `LedgerRecordingService` 测试：
  - [x] 首次 completed finish 后统计正确。
  - [x] 重复 completed finish 后统计不变。
  - [x] 首次 failed finish 后统计正确。
  - [x] 重复 failed finish 后统计不变。
  - [x] completed 转 failed 后统计与 run 表一致。
  - [x] failed 转 completed 后统计与 run 表一致。
- [x] 新增或更新 ReAct 入口链路测试：
  - [x] application 入口不再直接记录 run finish。
  - [x] domain workflow 仍能完整记录 start / finish。
  - [x] 同一 run 执行一次后 session 计数只增加一次。
- [x] 回归已有 ledger/memory 测试，确认 memoryPrompt 构建不受影响。
- [x] 如运行环境允许，执行相关 Maven 测试或至少编译受影响模块。

## 完成标准

- [x] ReAct 同一执行路径只有一个 run lifecycle owner。
- [x] application 入口不再与 domain workflow 重复记录 run start / finish。
- [x] `recordRunFinished(...)` 对重复调用具备幂等语义。
- [x] session `runCount / finishedRunCount / failedRunCount` 与 run 表事实一致。
- [x] 单元测试覆盖重复 finish 和终态转换场景。
- [x] 现有 LLM / Tool ledger 写入、memoryPrompt 注入不被破坏。
