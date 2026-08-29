## ADDED Requirements

### Requirement: Report Rich Tool 生成正式交付 Artifact
系统 SHALL 提供可被 ReAct 发现和调用的 `report_tool`。该工具必须接收报告任务、显式输入 Artifact 标识、输出文件名和 `markdown`、`html`、`ppt` 三种输出类型，并将 `ppt` 生成为 HTML Slides Artifact。

#### Scenario: 基于调研产物生成 Markdown 报告
- **WHEN** ReAct 为 `report_tool` 提供当前会话内可访问的 Markdown 输入 Artifact、合法任务和 `markdown` 输出类型
- **THEN** 系统必须生成一个正式 Markdown output Artifact，并向 ReAct 返回受控摘要、输出 Artifact ID、格式和读取指引

#### Scenario: 基于文本材料生成网页报告或幻灯片
- **WHEN** ReAct 提供合法文本类输入 Artifact 且输出类型为 `html` 或 `ppt`
- **THEN** 系统必须分别生成 HTML 报告或 HTML Slides Artifact，并以正式 Artifact 形式登记和交付

### Requirement: Report 输入必须经 Artifact 边界解析
系统 SHALL 在 Java 侧先校验每个 `inputArtifactId` 的归属、可见性、删除状态、可读取性和首批支持的文本类型，再向 Python Report 服务传递内部受控描述符。`storageType` 和 `storageKey` 只能用于 Java 到 Python 的内部读取协议与 Storage Backend。

#### Scenario: 输入 Artifact 可用
- **WHEN** 所有输入 Artifact 属于当前会话、未删除、可访问且为支持的文本类内容
- **THEN** Java 必须建立 Report 执行记录并将受控描述符传递给 Python，Python 必须按上下文预算读取和聚合材料

#### Scenario: 输入 Artifact 不可用或不支持
- **WHEN** 任一输入 Artifact 不存在、不可访问、已删除、超出读取限制或为不支持的二进制类型
- **THEN** 系统必须以受控错误或限制摘要结束调用，且不得在 observation、事件、日志摘要或前端数据中泄露存储路径或对象定位

### Requirement: Report 格式生成遵循受控预算
Python Report 服务 SHALL 对输入材料执行格式归一化、单文件和总上下文预算截断，并选择与输出类型对应的 Markdown、HTML 或 HTML Slides Prompt；最终 HTML/Slides 在写入 Artifact 前必须清除模型可能附带的 Markdown 代码围栏和多余包装。

#### Scenario: 输入总量超过模型上下文预算
- **WHEN** 输入 Artifact 内容超过当前 Report Runtime 的允许上下文预算
- **THEN** 服务必须按确定的优先顺序截断材料、继续生成报告，并在终态受控摘要中标记截断或限制信息

#### Scenario: 模型输出 HTML 围栏
- **WHEN** HTML 或 HTML Slides 模型输出包含 `html:` 前缀或 Markdown 代码围栏
- **THEN** 最终写入的 Artifact 必须为可独立预览的 HTML 文本，不得保留该包装

### Requirement: Report 专属执行投影记录输入输出关系
系统 SHALL 使用 `report_execution` 记录每次 Report 工具调用的专属执行状态、格式、输出文件名、受控摘要、错误和最终输出 Artifact，并使用 `report_execution_input_artifact` 按顺序关联输入 Artifact。两张表和所有字段必须具有中文注释。

#### Scenario: 正常完成的 Report 调用
- **WHEN** Report 服务成功返回正式输出 Artifact
- **THEN** `report_execution` 必须与同一 `tool_invocation_ledger` 一对一关联、记录完成状态与输出 Artifact ID，输入关联表必须保留去重且有序的输入 Artifact 关系

#### Scenario: Report 调用失败
- **WHEN** Report 生成、协议校验、输入读取或 Artifact 登记失败
- **THEN** `report_execution` 必须记录受控失败状态、错误码和错误摘要，且不得保存报告正文、内部 locator 或未登记的伪 Artifact

### Requirement: Report 输出进入通用 Artifact 和 ReAct 闭环
系统 SHALL 在 Python 写入最终文件后校验返回的 Artifact Descriptor，并使用 `ArtifactRuntimeRegistrationService` 登记 Artifact。Report 的 observation 必须包含可支持后续决策的摘要、格式、限制、输出 Artifact ID 或受控失败原因。

#### Scenario: 最终文件登记成功
- **WHEN** Python 返回完整且可验证的输出 Artifact Descriptor
- **THEN** Java 必须通过统一 Artifact Runtime 服务写入 Artifact Ledger、绑定当前 Run 并在事务提交后发布一次 `ARTIFACT_CREATED`

#### Scenario: ReAct 需要利用已生成报告
- **WHEN** `report_tool` 返回成功 observation
- **THEN** observation 必须提供输出 Artifact 的稳定标识、内容摘要和读取指引，而不是仅返回“生成成功”或完整报告正文

### Requirement: Report 历史回放恢复稳定业务事实和文件
系统 SHALL 通过位于 Ledger Replay 富工具扩展目录的 `ReportRuntimeReplayProjector` 重建 Report 的稳定阶段、正式 Artifact 和终态工具结果；回放实现不得依赖 Report 包中的 Ledger 或 Artifact 直接写入代码。

#### Scenario: 已完成 Report 的历史回放
- **WHEN** 用户查询包含已完成 Report 工具调用的历史 Run
- **THEN** Replay 必须恢复稳定阶段、Report 工具终态和 Artifact 文件卡，且不恢复报告正文增量流

