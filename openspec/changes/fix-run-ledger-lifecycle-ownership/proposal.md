# 修复 Run Ledger 生命周期单一所有权

## 概览

当前项目已经具备 `session_ledger`、`run_ledger`、`llm_invocation_ledger`、`tool_invocation_ledger`、`artifact_ledger` 五类账本能力，并且 ReAct / Workflow / Fixed / Auto / Flow 等执行链路已经接入了 run start / finish 记录。

但现有 ReAct 链路存在一个结构性风险：application 入口和 domain workflow 都在记录同一个 run 的生命周期。`recordRunStarted` 有幂等保护，因此重复 start 的危害暂时较小；但 `recordRunFinished` 会触发 session 统计字段递增，如果同一 run 被重复 finish，会造成 `finishedRunCount` / `failedRunCount` 漂移，进而污染后续 memory、会话列表和运行诊断。

本次变更只聚焦一个目标：明确 run 生命周期的唯一所有者，并让 run finish 具备幂等语义。

## 背景与问题

### 1. ReAct 链路存在双层生命周期记录

当前 application 层 `ReactAgentExecuteStrategy` 会：

- 创建 `AgentContext`
- 设置 `runId / requestId / traceId`
- 调用 `ledgerFactService.recordRunStarted(...)`
- 调用 domain workflow
- 在成功或异常时调用 `recordRunFinished(...)`

同时 domain 层 `ReactAgentWorkflowExecuteStrategy` 也会：

- 准备或补齐 ledger context
- 调用 `ledgerFactService.recordRunStarted(...)`
- 执行业务 workflow
- 在成功或异常时调用 `recordRunFinished(...)`

这意味着同一个 run 可能被 application 和 domain 各 finish 一次。

### 2. finish 当前不是严格幂等

`recordRunFinished(...)` 当前会更新 `run_ledger`，随后调用 `touchSessionOnRunFinish(...)` 更新 session：

- 成功时 `finishedRunCount + 1`
- 失败时 `failedRunCount + 1`

如果同一个 run 被重复 finish，即便最终 `run_ledger` 只有一条记录，session 统计字段也可能重复累加。

### 3. 统计漂移会影响后续模块

session 统计不是纯展示字段，它会影响：

- 会话管理和排序
- memory 按 session 聚合时的上下文判断
- 后续 replay / debug 对运行次数、失败次数的解释
- 线上问题排查时对 run 生命周期的信任

因此这不是日志小瑕疵，而是 ledger 作为事实源前必须先修的基础一致性问题。

## 目标

- 明确 run 生命周期的唯一所有者。
- 移除 ReAct 链路中 application 与 domain 的重复 start / finish 记录。
- 保证 `recordRunFinished(...)` 对同一 run 重复调用时不会重复累加 session 统计。
- 保留 LLM / Tool invocation 写账本的现有能力。
- 保留 memory 执行前注入的现有能力。
- 用测试覆盖重复 finish、成功后重复 finish、失败后重复 finish、状态转换等关键场景。

## 非目标

- 本次不重构 artifact 账本模型。
- 本次不实现 replay projector。
- 本次不新增 step ledger。
- 本次不重做 memory 抽取策略。
- 本次不调整工具 `llmObservation / structuredOutput / artifactRefs` 协议。
- 本次不大规模重构所有执行策略，只处理 run 生命周期所有权和统计幂等。

## 变更范围

本次变更包括：

- 梳理 application 层和 domain 层执行策略的 run 生命周期职责。
- 确定 domain workflow / execute strategy 是 run lifecycle owner。
- 调整 application 入口，使其只负责：
  - 生成或传递 `requestId / runId / traceId`
  - 构造 `AgentContext`
  - 绑定 stream / printer / resultWriter
  - 调用 domain 执行
  - 处理入口级日志与异常透传
- 调整 domain workflow / execute strategy，使其负责：
  - run start
  - memory 执行前注入
  - 业务执行
  - run finish
  - 异常场景下 run failure finish
- 调整 `LedgerRecordingService.recordRunFinished(...)`，避免同一 run 重复 finish 时重复更新 session 计数。
- 补充测试，确保 session 统计与 run 状态一致。

## 预期结果

完成后，同一个 run 的生命周期将满足：

- start 最多产生一个 `run_ledger` 运行记录。
- finish 可以被重复调用，但 session 统计只反映一次最终结果。
- application 入口不再与 domain workflow 抢占 run lifecycle owner 职责。
- 后续 artifact / memory / replay 正式化可以信任 session/run 统计。

## 为什么现在做

artifact 和 memory 正式化都依赖 ledger 事实可信。如果 run 生命周期还存在重复 finish，后续越多模块读取 session/run 统计，问题会越隐蔽。先修这个点，属于小范围、高收益、低争议的地基修正。

