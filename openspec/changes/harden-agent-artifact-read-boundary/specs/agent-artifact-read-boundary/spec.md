## ADDED Requirements

### Requirement: Agent 仅使用稳定 Artifact 身份读取正文
系统 SHALL 仅向 ReAct 暴露 `artifactId`、`offset` 与 `limit` 作为 `artifact_read` 的调用参数，且 SHALL 拒绝由 LLM 传入的 `storageType`、`storageKey`、路径或其他内部存储定位字段。

#### Scenario: 模型按 Artifact ID 读取正文片段
- **WHEN** ReAct 使用有效的 `artifactId`、可选 `offset` 和 `limit` 调用 `artifact_read`
- **THEN** 系统 SHALL 根据当前运行账本定位内容，并向模型返回受限正文片段及连续读取所需的 `nextOffset`

#### Scenario: 模型注入内部 locator
- **WHEN** ReAct 在 `artifact_read` 参数中包含 `storageType`、`storageKey` 或路径字段
- **THEN** 系统 SHALL 拒绝本次调用且不得访问对应存储对象

### Requirement: Java 必须授权并私下解析读取 locator
系统 SHALL 在 Java 侧依据当前 Session、Artifact 可见性、角色、软删除状态、文本可读性、大小预算和 Ledger locator 完整性判定 Agent 是否可以读取 Artifact；内部 locator 仅可用于 Java 到 Python 的私有调用。系统 MUST 保留同一 Session 内跨 Run 的 Artifact 复用能力。

#### Scenario: 当前 Session 的可读取文本 Artifact
- **WHEN** 当前 Session 下存在 `visible`、`output`、未删除且可读取的文本 Artifact
- **THEN** Java SHALL 私下向 Python 提供该 Artifact 的 `storageType` 与 `storageKey` 以完成分段读取

#### Scenario: 非当前 Session 或不可用 Artifact
- **WHEN** Artifact 不属于当前 Session、已删除、不可见、非 output、不是支持的文本类型或超出预算
- **THEN** 系统 SHALL 返回受控失败且不得将 locator 或正文暴露给模型

### Requirement: LLM observation 不得泄露内部存储定位信息
系统 SHALL 确保 `artifact_read` 的 LLM observation 和 LLM 可见 structured output 不包含 `storageType`、`storageKey`、`storageRef`、本地路径、对象存储 key 或底层存储异常。

#### Scenario: 成功读取 S3 Artifact
- **WHEN** Agent 成功读取存储于 S3-compatible Backend 的 Artifact
- **THEN** observation SHALL 仅包含 Artifact ID、文件名、读取范围、分页状态和正文片段，不包含对象存储 locator

#### Scenario: 存储读取失败
- **WHEN** Java 私下调用 Python 读取失败
- **THEN** 模型 SHALL 仅收到受控失败原因，且不包含 endpoint、bucket、storage key、路径或正文
