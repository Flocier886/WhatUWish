## ADDED Requirements

### Requirement: 真实 artifact 的稳定存储
系统 SHALL 在工具产生可复用文件后，将文件本体保存到受控 artifact storage，并为其生成稳定的 `artifactId` 和 `storageKey`。artifact ledger、Java runtime context 与 LLM context MUST 只保存引用、元数据和摘要，不得保存文件正文。

#### Scenario: Python 工具写出文件
- **WHEN** `artifact_save`、`file_write` 或 `skill_script_runner` 成功产生需要复用的文件
- **THEN** 文件被放入按 session/run 隔离的 artifact storage，且响应包含 `artifactId`、`fileName`、`storageKey`、大小、类型与摘要

#### Scenario: 相同文件被多字段声明
- **WHEN** 同一已保存文件同时出现在 `artifacts` 和 `generatedArtifacts`
- **THEN** 两个声明引用相同的稳定存储身份，且不得重复复制文件本体

### Requirement: artifact 存储生命周期与访问
系统 SHALL 将临时工作文件与已登记 artifact 区分管理。已登记 artifact 在配置的保留期内 MUST 可通过 storage gateway 按 `storageKey` 访问；清理不得在 run 结束时立即删除已登记文件。

#### Scenario: 当前运行读取已登记文件
- **WHEN** 运行中的工具或 artifact read-back 请求已登记 artifact 的 `storageKey`
- **THEN** 存储层返回受控读取结果或明确的不可访问错误，而不依赖原始临时工作路径

#### Scenario: 清理临时工作区
- **WHEN** 工具临时工作区被清理
- **THEN** 未登记的临时文件可被删除，已登记 artifact 的稳定存储对象保持不受影响

### Requirement: 存储元数据完整性
系统 SHALL 记录 artifact 的文件名、类型、大小、哈希或等价完整性标识、来源和可见性；无法提供稳定文件定位的普通文本、摘要或 tool result MUST NOT 被提升为 artifact。

#### Scenario: 无稳定定位的工具摘要
- **WHEN** 工具只返回普通 `llmObservation`、`outputText` 或无存储引用的 structured summary
- **THEN** 系统不创建 artifact storage 对象，也不向 artifact registry 或 ledger 登记该摘要
