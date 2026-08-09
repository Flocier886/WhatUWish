## ADDED Requirements

### Requirement: 交付文件必须使用统一且受控的展示投影
系统 SHALL 将可交付 Artifact 投影为统一的交付文件模型，至少包含 `artifactId`、`runId`、文件名、Artifact 类型、MIME、大小、受控摘要、来源阶段、访问状态、预览支持能力和下载支持能力。该模型 MUST 不包含 Artifact 正文、`storageKey`、`storageRef`、本地路径、对象 key、持久化下载 URL 或持久化预览 URL。

#### Scenario: 生成可见 output Artifact
- **WHEN** 工具显式声明一个可见且角色为 output 的真实 Artifact
- **THEN** 系统在交付投影中以统一交付文件模型关联该 Artifact，而不要求前端根据工具名称解析原始工具结果

### Requirement: Live 与 History Replay 必须复用同一交付语义
系统 SHALL 从同一 Artifact Ledger 事实和交付投影规则构建 Live Run 与 History Replay 中的交付文件信息。相同 Run 的同一 Artifact 在 Live 与 Replay 中 MUST 具有相同身份、访问状态和主要展示能力。

#### Scenario: DeepSearch Artifact 的历史回放
- **WHEN** 用户回放一个已经完成且带有 DeepSearch Markdown Artifact 的 Run
- **THEN** 回放展示与该 Run 实时完成后相同的交付文件身份、预览能力和下载能力

### Requirement: 前端必须按受控能力而非工具来源渲染文件
前端 SHALL 根据交付文件模型中的 MIME、访问状态和 `previewSupported` / `downloadSupported` 渲染文件操作。前端 MUST 不根据 `toolName`、`presentation.kind`、`storageKey`、`storageRef`、`ossUrl`、`domainUrl`、`downloadUrl` 或 `previewUrl` 推断文件访问方式。

#### Scenario: Markdown 文件可预览
- **WHEN** 交付文件模型声明某个 Markdown Artifact 可预览
- **THEN** 前端通过 Artifact Content Access API 请求预览内容并使用安全 Markdown 渲染器显示

#### Scenario: 非预览格式的可下载文件
- **WHEN** 交付文件模型声明文件不可预览但可下载
- **THEN** 前端显示下载操作且不尝试使用工具专属 Renderer 或原始 URL 打开文件

#### Scenario: Artifact 内容不可访问
- **WHEN** 交付文件模型或文件访问 API 表示 Artifact 已删除、缺失或无访问权限
- **THEN** 前端显示受控不可访问状态并隐藏或禁用不再可用的预览和下载操作
