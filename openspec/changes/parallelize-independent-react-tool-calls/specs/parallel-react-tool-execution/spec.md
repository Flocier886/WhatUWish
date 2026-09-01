## ADDED Requirements

### Requirement: ReAct SHALL execute an independent tool-call batch with stable identities
当一次 ReAct 思考返回多个有效 Tool Call 时，系统 SHALL 在提交异步执行前按模型返回顺序为每个调用固定
`toolCallId`、从零开始的 `dispatchOrder` 和唯一 Tool Invocation 身份。普通 Tool 与 Rich Tool SHALL 通过统一
Tool Runner 批次边界预备调用；公共 ReAct 调度 SHALL NOT 依据具体工具名称决定并发、串行或生命周期处理。

#### Scenario: A batch contains normal and Rich Tool calls
- **WHEN** 模型在同一轮返回一个普通 Tool Call 和一个 Rich Tool Call
- **THEN** 系统为两者分别建立 RUNNING Tool Invocation 并发布可关联的开始事实，且每个调用保留原始 dispatchOrder

#### Scenario: A tool call cannot be prepared
- **WHEN** 某个 Tool Call 的工具不存在或开始事实无法持久化
- **THEN** 系统仅将该调用收敛为受控失败结果，不执行业务工具，且同批其他已预备调用仍可完成

### Requirement: ReAct SHALL run prepared calls concurrently and merge Agent context in model order
系统 SHALL 使用有界执行器并发执行同一批已预备调用，并在全部调用到达终态后，由 ReAct 主线程按模型原始 Tool Call
顺序追加 Tool Execution Result、TOOL memory、lastObservation 和 trace。worker SHALL NOT 直接修改上述 Agent
决策上下文字段。

#### Scenario: Later-dispatched tool completes first
- **WHEN** 同轮第二个 Tool Call 比第一个 Tool Call 更早完成
- **THEN** 下一轮 LLM 看到的 TOOL memory 与 lastObservation 仍先包含第一个调用的 observation，再包含第二个调用的 observation

#### Scenario: Independent calls produce artifacts concurrently
- **WHEN** 同轮两个独立调用分别产生 Artifact
- **THEN** 每个 Artifact SHALL 关联其自己的 toolCallId 与 toolInvocationId，且不会被登记到另一调用的 Tool Invocation

### Requirement: Batch execution SHALL preserve the boundary for dependent calls
批次调度器 SHALL NOT 根据工具名称、参数文本或 Rich Tool 类型推断数据依赖，也 SHALL NOT 在公共模块为特定工具设置
白名单或串行例外。依赖此前 observation、Artifact 或副作用的调用 SHALL 由后续 ReAct 轮次承担。

#### Scenario: A report requires a prior research artifact
- **WHEN** 模型尚未获得 DeepSearch 的终态 observation 与 Artifact
- **THEN** 系统不得由并发调度器强行让 Report 与 DeepSearch 同批串联或猜测输入，模型应在后续轮次决定 Report 调用

### Requirement: Existing single-call execution SHALL remain compatible
现有通过 `ToolRunner.run(...)` 发起的单 Tool Call SHALL 继续完成一次开始、一次执行和一次终态生命周期；本变更不得
要求旧调用方主动构造批次或已预备调用对象。

#### Scenario: Legacy single tool path invokes a normal tool
- **WHEN** 兼容调用方继续调用既有单工具执行入口
- **THEN** 工具得到与变更前等价的 Tool Invocation、Artifact 和 observation 结果
