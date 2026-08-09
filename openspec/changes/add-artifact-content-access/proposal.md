## Why

当前运行时已经能够将 DeepSearch 等工具生成的真实 Artifact 写入 Artifact Ledger，并在 Live SSE 与 History Replay 中展示受控元数据；但用户只能看到关联信息，不能通过正式、受控的链路预览或下载交付文件。此前删除 Java 复用 `artifact_read` 读取正文的路径后，文件内容访问的职责已被正确地从 Agent 决策工具中剥离，现需建立独立的用户文件服务。

该能力必须在后续接入 OSS / S3 / MinIO 前先固定稳定的内容访问契约。否则前端、Replay 或工具投影若直接依赖本地路径、`storageKey`、`storageRef` 或持久化下载 URL，将在存储迁移、授权治理和第二个 Rich Tool 接入时产生系统性返工与安全风险。

## What Changes

- 新增由后端拥有的 Artifact Content Access 服务，为已登记且可交付的 Artifact 提供受控元数据查询、预览和下载能力。
- 新增存储无关的 Artifact 内容存储端口，并以当前本地 Artifact storage 实现首个 Adapter；Controller、Runtime Event、Replay DTO 和前端不得读取内部存储定位信息。
- 新增基于 Artifact Ledger 可用性、可见性及 Run / Session 归属的访问决策边界；软删除、存储缺失、不可预览和作用域不匹配均返回稳定的受控状态。
- 扩展最终交付文件的展示 DTO 与前端文件卡片，使 Live Run 与 History Replay 使用相同的交付文件模型；第一批支持 Markdown 预览和通用文件下载。
- 明确 `artifact_read` 仅用于 ReAct / Agent 的受限决策上下文，禁止将其作为用户预览、下载或前端文件读取通道。
- 不恢复向 Runtime Event、Replay 或前端下发 `storageKey`、`storageRef`、本地路径、正文或持久化 `downloadUrl` / `previewUrl` 的旧模式。

## Capabilities

### New Capabilities

- `artifact-content-access`: 对真实 Artifact 执行可用性、作用域与访问能力判定，并提供受控的预览、下载与失败语义。
- `artifact-content-storage`: 通过存储端口隔离本地与未来对象存储实现，保证内容访问契约不依赖物理存储形态。
- `artifact-delivery-presentation`: 将可交付 Artifact 投影为统一的前端交付文件模型，并在 Live / Replay 中一致展示和操作。

### Modified Capabilities

- 无。

## Impact

- 后端：新增文件访问 application/domain 服务、存储 Port 与本地 Adapter，并接入 Artifact Ledger、`ArtifactRuntimeReferenceResolver`、运行历史读取和 HTTP Controller。
- API：新增 Artifact metadata、preview、download 的受控 HTTP 接口；扩展交付文件 DTO，但不改变 Runtime Event / Replay 传输 Artifact 正文的边界。
- 前端：扩展 Runtime 数据源、Artifact 文件卡片和最终结果区，接入 Markdown 预览、下载操作及不可访问反馈。
- 测试：新增跨 Run / Session、可见性、软删除、物理缺失、预览格式与本地存储实现的测试；增加真实 DeepSearch Artifact 的端到端验收。
- 后续依赖：OSS / S3 / MinIO Adapter、签名访问、迁移、配额、保留期和更多文件 Renderer 在保持本次访问协议不变的前提下后续独立实现。
