## ADDED Requirements

### Requirement: Tool Invocation 必须拥有可持久化的开始事实
系统 SHALL 在正式工具执行前创建状态为 RUNNING 的 Tool Invocation Ledger，并在持久化成功后发布版本化 `TOOL_STARTED` Runtime Event。开始事件 MUST 引用已持久化的 `toolInvocationId`，不得由 Controller、日志或前端临时伪造。

#### Scenario: 普通工具开始执行
- **WHEN** Agent 调度一个已注册的普通工具
- **THEN** 系统先保存唯一 RUNNING Tool Invocation，再发布关联相同 invocation 的 `TOOL_STARTED`，随后才进入工具业务执行

#### Scenario: 开始事实无法持久化
- **WHEN** Tool Invocation 的开始写入没有成功
- **THEN** 系统不得发布 `TOOL_STARTED` 或其他声称该调用正在运行的展示事件

### Requirement: 开始与终态必须更新同一 Tool Invocation
系统 MUST 使用同一 `toolInvocationId` 表达一次工具调用的 RUNNING 与最终状态。成功、部分成功、业务失败、工具不存在和执行异常均不得为同一 `toolCallId` 创建平行完成记录。

#### Scenario: 普通工具成功完成
- **WHEN** 已开始的普通工具返回成功结果
- **THEN** 系统更新同一 Tool Invocation 为真实终态，在终态持久化后发布 `TOOL_RESULT`，并保持 startedAt 与 finishedAt 可审计

#### Scenario: 工具执行发生异常
- **WHEN** 已开始的工具在查找、调用或结果归一化期间失败
- **THEN** 系统以受控错误完成同一 Tool Invocation，不遗留由该异常分支造成的第二条记录

### Requirement: Tool Started Payload 必须保持安全且有限
`TOOL_STARTED` Payload SHALL 只包含展示与关联所需的工具身份、父调用、步骤、RUNNING 状态和受控参数摘要。Payload MUST NOT 包含原始 request JSON、工具 metadata、secret、网页正文、Artifact locator、对象存储信息或持久 URL。

#### Scenario: 前端接收工具开始事件
- **WHEN** Live SSE 或 History Replay 返回 `TOOL_STARTED`
- **THEN** 消费者能够识别工具与 invocation 关联，但无法从事件读取内部请求载荷、凭证或文件存储定位信息

### Requirement: History Replay 必须重建真实工具生命周期
系统 SHALL 从已持久化 Tool Invocation 重建 `TOOL_STARTED`、可选 Rich `TOOL_PROGRESS` 与真实 `TOOL_RESULT` 的确定性顺序。Replay MUST 保留成功、部分成功与失败的真实终态，不得把所有非 SUCCESS 状态统一伪装为 FAILED。

#### Scenario: 回放已完成的普通工具
- **WHEN** 历史 Tool Invocation 同时具有 startedAt 与真实终态
- **THEN** Replay 先返回 `TOOL_STARTED` 再返回同一 invocation 的 `TOOL_RESULT`，并为 Run 生成连续 sequence

#### Scenario: 回放包含 Rich Tool 过程
- **WHEN** 历史 invocation 具有已提交的 Rich Progress
- **THEN** Replay 将 Progress 放在同一 invocation 的开始事件与终态事件之间，并保留 Rich Runtime Event 的稳定身份

#### Scenario: 终态 Run 存在悬挂 Invocation
- **WHEN** Run 已经结束但某个 Tool Invocation 仍为 RUNNING 且没有真实终态
- **THEN** Replay 保留开始事实、不得生成虚假 Tool Result，并将回放标记为数据不完整

### Requirement: Rich Tool 既有展示合同必须保持兼容
系统 SHALL 在增加工具开始事实时保留 Rich Tool 的 versioned Progress、专属执行投影、Artifact 关联与终态发布职责，不得把 Rich presentation 合并进普通 Tool Started/Result Payload。

#### Scenario: DeepSearch 执行
- **WHEN** DeepSearch 从开始进入多个业务阶段并产生 Artifact
- **THEN** 消费者收到同一 invocation 的开始、既有受控 Progress、终态和 Artifact 引用，且 presentation 合同与 Artifact preview 合同继续分离
