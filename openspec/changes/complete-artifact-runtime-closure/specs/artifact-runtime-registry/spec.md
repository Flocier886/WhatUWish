## ADDED Requirements

### Requirement: per-run artifact registry
系统 SHALL 为每次 Agent run 维护独立的 artifact runtime registry。registry MUST 是当前运行中工具产物来源、tool-call 归属、可见性和运行期查询的唯一事实源。

#### Scenario: 工具产物登记
- **WHEN** 工具执行返回具备稳定存储定位的显式 artifact 描述
- **THEN** 系统以 run/session/request/step/toolCall/toolName 来源和 artifact 元数据创建一个 runtime binding

#### Scenario: 并发或相邻运行
- **WHEN** 两次不同的 Agent run 分别生成 artifact
- **THEN** 两个 run 的 registry 内容相互隔离，任何查询不得返回另一 run 的 binding

### Requirement: 描述符采集与去重
系统 SHALL 仅从正式 artifact 协议字段采集描述符，包括 Python `artifacts`、skill `generatedArtifacts` 及受支持的结构化 artifact 引用。registry MUST 在同一来源范围内按稳定 artifact 身份去重，并保留不同 tool call 的独立事实归属。

#### Scenario: 重复的协议声明
- **WHEN** 同一 tool call 在多个正式响应字段重复声明同一 `artifactId` 或 `storageKey`
- **THEN** registry 仅保留一个 binding，且后续 ledger 仅产生一条对应 artifact 记录

#### Scenario: 普通工具结果
- **WHEN** 工具仅返回文本结果、LLM observation 或非 artifact 的 structured output
- **THEN** collector 和 registry 不得根据内容猜测或创建 artifact binding

### Requirement: registry 驱动 ledger 关联
系统 SHALL 在当前 tool call 的 binding 已登记且最终 observation 已生成后写入 tool invocation ledger，并以返回的 `toolInvocationId` 将 registry binding 写入 artifact ledger。artifact ledger MUST 保留真实产物的完整来源和稳定存储元数据。

#### Scenario: 成功工具调用产生文件
- **WHEN** 工具成功生成并登记一个可见 output artifact
- **THEN** tool invocation 和 artifact ledger 均被记录，artifact 行包含相同的 runId、toolCallId 和对应的 toolInvocationId

#### Scenario: 工具失败前已生成文件
- **WHEN** 工具最终返回失败但已成功保存并声明有效 artifact
- **THEN** registry 与 artifact ledger 仍记录该已发生的文件产物事实，并保留工具失败事实在 tool ledger 中

#### Scenario: artifact ledger 落账异常
- **WHEN** registry 已成功登记但 artifact ledger 写入出现非致命异常
- **THEN** 工具主流程和 registry 不被中断，系统记录可诊断错误并允许幂等补偿写入
