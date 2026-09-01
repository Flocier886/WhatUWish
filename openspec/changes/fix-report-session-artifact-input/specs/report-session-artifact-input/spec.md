## ADDED Requirements

### Requirement: Report 可以受控读取同一会话的历史文本 Artifact
系统 SHALL 允许 `report_tool` 处理模型显式传入的、属于当前 `sessionId` 历史 Run 的文本输出 Artifact。Java MUST 在调用 Python 前从 Artifact Ledger 校验 Artifact 的会话归属、可见性、未删除状态、`output` 角色、支持的文本类型及单文件/总输入大小预算，并仅向 Python 传递服务端解析后的私有输入描述。

#### Scenario: 同一会话的后续 Run 整理前一 Run 报告
- **WHEN** 当前 Report Run 显式引用同一 session 中前一 Run 产生的可见文本输出 Artifact
- **THEN** 系统 MUST 解析该 Artifact 并允许 Report 使用其内容生成属于当前 Run 的新交付物

#### Scenario: 当前 Run 未自动吸入历史 Artifact
- **WHEN** `report_tool` 未显式传入 `inputArtifactIds`
- **THEN** 系统 MUST 保持现有的当前 Run 调研材料候选发现范围，不得扫描或自动选择会话历史 Artifact

### Requirement: Report 跨会话与不安全输入必须继续拒绝
系统 MUST 拒绝不属于当前 session、已软删除、不可见、非 `output`、非支持文本类型、无存储内容或超过输入预算的 Report Artifact；拒绝时不得调用 Python Report 服务或暴露内部存储定位。

#### Scenario: 其他会话的 Artifact 被显式引用
- **WHEN** `report_tool` 接收到属于其他 session 的 Artifact ID
- **THEN** 系统 MUST 返回 `report_input_forbidden`，且不得读取或传递该 Artifact 内容

#### Scenario: 历史 Artifact 已不可用
- **WHEN** 同一 session 的历史 Artifact 已被软删除、不可见或不再满足文本/预算约束
- **THEN** 系统 MUST 按现有受控错误语义拒绝该输入，而不得因其属于同一 session 绕过检查
