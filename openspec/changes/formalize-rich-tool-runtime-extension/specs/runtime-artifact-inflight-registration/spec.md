## ADDED Requirements

### Requirement: Rich Tool 运行中 Artifact 必须通过 Artifact Runtime 正式登记
系统 SHALL 在 Artifact 模块提供统一的运行中登记入口。该入口必须接收已校验的 `ArtifactRuntimeDescriptor`、来源与 Tool Invocation 关联，并完成 Artifact Ledger 语义校验、幂等登记、当前 Run Registry 绑定及提交后 `ARTIFACT_CREATED` 发布。

#### Scenario: DeepSearch 在终态前生成研究报告
- **WHEN** DeepSearch 的合法 `artifact_created` 阶段携带可寻址报告 descriptor
- **THEN** Artifact Runtime 必须在当前 Tool Invocation 下登记同一稳定 `artifactId`，绑定当前 Run，并在提交后发布正式 `ARTIFACT_CREATED`

#### Scenario: Artifact 创建事件被重复投递
- **WHEN** 同一个 Rich Tool Artifact 被重复投递
- **THEN** 系统必须不创建重复 Artifact Ledger 行、不创建重复 Runtime Registry binding，且不向用户重复发布正式 Artifact 事件

### Requirement: 运行中登记必须保留统一 Artifact 语义
系统 MUST 以 `ArtifactRuntimeDescriptor` 作为项目内正式运行时 Artifact 模型，并保留既有 artifact role、visibility、metadata、hash、MIME、文件大小与存储定位语义。跨语言协议中的工具专属 Artifact JSON 只能作为受控输入 DTO，不得成为第二套 Artifact 领域模型。

#### Scenario: DeepSearch 协议 Artifact 被映射
- **WHEN** DeepSearch 接收 Python 返回的 Artifact JSON
- **THEN** 系统必须先校验协议字段并映射为 `ArtifactRuntimeDescriptor`，再调用 Artifact Runtime 登记入口

#### Scenario: 已登记 Artifact 被文件服务读取
- **WHEN** 用户通过现有 metadata、preview 或 download 文件服务访问已登记的 Rich Tool Artifact
- **THEN** 系统必须继续只通过 Artifact Ledger 和受控内容访问链路解析文件，且不得向前端暴露内部存储定位

### Requirement: 具体 Rich Tool 不得复制 Artifact 基础设施
系统 MUST 禁止具体 Rich Tool 业务包直接写入 `IArtifactLedgerRepository`、手工组装 `ArtifactLedgerEntity`、手动绑定通用 Artifact Registry 或自行发布 `ARTIFACT_CREATED`。

#### Scenario: DeepSearch 处理 artifact_created
- **WHEN** DeepSearch 处理其上游 artifact_created 阶段
- **THEN** DeepSearch 仅负责协议语义校验与 descriptor 映射，Artifact 登记、副作用和发布必须由 Artifact Runtime 拥有
