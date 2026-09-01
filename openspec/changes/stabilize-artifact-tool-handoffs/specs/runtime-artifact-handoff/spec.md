## ADDED Requirements

### Requirement: 当前 Run 研究产物的受控发现
系统 SHALL 基于当前 `AgentContext` 的 Artifact Runtime Registry 发现可供下游 Report 消费的研究材料候选。候选 MUST 是当前 Run 中由 `deep_search_tool` 产生、类型为 `research_source_package`、角色为 `output` 且对用户可见的 Artifact；候选发现不得暴露或返回存储定位信息。

#### Scenario: DeepSearch 成功生成研究材料
- **WHEN** DeepSearch 在当前 Run 中登记一个符合条件的研究材料 Artifact
- **THEN** 后续 Report 调用可以将该 Artifact 作为自动输入候选，并且候选仅以 Artifact ID 参与后续授权解析

#### Scenario: 当前 Run 不存在研究材料
- **WHEN** Report 未显式指定输入且当前 Run 没有符合条件的研究材料 Artifact
- **THEN** 系统 MUST 拒绝启动 Report 并返回可诊断的输入缺失错误，不得扫描或使用其他 Run 的 Artifact

### Requirement: Report 的显式优先与自动输入选择
系统 SHALL 允许 `report_tool` 的 `inputArtifactIds` 缺省。当调用方提供非空且合法的 `inputArtifactIds` 时，系统 MUST 仅使用该显式列表；当调用方未提供或提供空列表时，系统 MUST 使用当前 Run 的受控研究材料候选。两种模式最终都 MUST 经由同一 Report Artifact Ledger 授权、MIME、大小、可见性、删除状态和 locator 完整性校验。

#### Scenario: 显式指定报告输入
- **WHEN** 调用方提供一个或多个合法 `inputArtifactIds`
- **THEN** 系统 MUST 使用该列表并不得自动追加当前 Run 的其他 Artifact

#### Scenario: 自然报告调用自动消费调研材料
- **WHEN** 调用方仅提供报告任务和输出类型，且当前 Run 存在合格的 DeepSearch 研究材料
- **THEN** 系统 MUST 物化这些 Artifact ID、完成既有授权解析，并将解析后的私有输入发送给 Report 服务

#### Scenario: 自动候选未通过最终授权
- **WHEN** 自动发现的 Artifact 已删除、不可见、不是受支持文本、超出预算或缺少 locator
- **THEN** 系统 MUST 以现有受控错误拒绝该 Report 调用，且不得将未授权 locator 发送到 Python 服务

### Requirement: 跨工具交接的受控运行事实
系统 SHALL 在 Report 的执行事实中保存实际物化后的输入 Artifact ID 与输入数量，使 Live、Replay 和诊断能够追溯 Report 消费了哪些当前任务产物。系统 MUST NOT 因自动输入选择创建平行 Artifact 表、复制文件或把 `storageType`、`storageKey`、`storageRef` 暴露给 LLM observation、前端协议或通用执行结果。

#### Scenario: 自动输入的报告完成
- **WHEN** Report 通过当前 Run 的自动研究材料输入完成执行
- **THEN** 其执行记录与结构化结果 MUST 标识实际输入 Artifact ID 和数量，并继续使用正式 Report Artifact 作为输出交付物

### Requirement: DeepSearch 交付后的业务级 observation
系统 SHALL 在 DeepSearch 成功交付研究材料后，将“正式报告可直接受控消费本次研究材料”的业务状态提供给 Agent。该 observation MUST NOT 要求 Agent 先调用 `artifact_read`、手工转写 `inputArtifactIds` 或猜测内部存储字段。

#### Scenario: 用户要求调研后生成正式报告
- **WHEN** DeepSearch 已在当前 Run 完成交付，且用户任务要求正式报告
- **THEN** Agent 可以直接调用 `report_tool`，Report 自动解析本次研究材料，而无需额外 Artifact 读取步骤
