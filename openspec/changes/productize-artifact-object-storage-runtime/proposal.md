## Why

当前 Artifact 虽然已经具备后端拥有的预览、下载与 Renderer 体验，但物理内容仍由 Python 写入共享本地目录，再由 Java 从同一目录读取；Java/Python 一旦分机、容器化或多实例部署，账本中的文件引用就可能失效。现在需要在不改变现有文件服务、Runtime Event、Replay 和前端合同的前提下，建立可在本地存储与 S3-compatible 对象存储之间切换的正式存储运行时，并保证既有本地 Artifact 可兼容、可迁移、可回滚。

## What Changes

- 为内部 Artifact locator 增加明确的存储类型语义，由后端存储路由按 `storageType` 选择 Local 或 S3-compatible Adapter，不依据路径、URL 或 key 形态猜测来源。
- 将 Python `artifact_storage` 收敛为正式写入/读取 Port 与可配置 Backend，使 DeepSearch、`artifact_save`、`file_write`、`web_fetch` 和 skill 产物复用同一存储能力，不再分别写死 `local_artifact_storage`。
- 新增 S3-compatible Backend 与 Java `ArtifactContentStore` Adapter；本阶段以用户虚拟机中的 MinIO 作为真实验收环境，同时保留 Local 实现作为默认开发与历史兼容能力。
- 定义版本化、与文件名和运行路径解耦的 object key 规则，使新 Artifact 可通过稳定 key 直接定位，并避免对象存储中的递归扫描。
- 为旧本地 Artifact 提供显式、可重复执行的迁移流程：复制对象、校验大小与 SHA-256、切换账本 locator、保留回滚来源；禁止应用启动时自动迁移或自动删除旧文件。
- 继续通过现有 `/api/v1/artifacts/{runId}/{artifactId}` metadata、preview 和 download API 提供用户访问；不把 endpoint、bucket、object key、凭证或签名 URL写入 Runtime Event、Replay、前端状态或公开 DTO。
- 增加真实 MinIO 闭环验收，覆盖 Python 写入、Java 跨进程读取、Live/final/Reader/download/Replay、旧本地兼容、迁移和对象缺失后的受控失败。
- 保持开发审查流程：实现与测试完成后停止，待用户审查代码和效果；本 change 不自动提交或推送。

## Capabilities

### New Capabilities

- `artifact-storage-routing-contract`: 内部存储类型、稳定 locator、Adapter 路由、未知存储降级和公开投影零泄露合同。
- `artifact-object-storage-runtime`: Python Artifact 存储 Port、Local/S3-compatible Backend、Java 对象存储读取 Adapter、配置与真实 MinIO 运行行为。
- `artifact-storage-migration`: 旧本地 Artifact 兼容读取、显式迁移、完整性校验、幂等重试、切换与回滚规则。

### Modified Capabilities

无。当前主规格目录尚未包含已同步的 Artifact 文件服务规格；本 change 通过新的 capability 描述对象存储增量，不改变既有公开文件访问与 Renderer 合同。

## Impact

- Python 主要影响 `app/runtime/artifact_storage.py`、统一存储配置和所有正式 Artifact 生产/决策读取入口；工具仍只声明 Artifact 事实，不拥有具体存储厂商逻辑。
- Java 主要影响 `ArtifactContentLocator`、`ArtifactContentStore` 选择边界、Local Adapter、对象存储 Adapter、内容访问集成配置及相关测试；`ArtifactContentAccessService` 继续拥有账本、Run 归属与授权决策。
- 基础设施增加 S3-compatible Java/Python 客户端依赖和外部 MinIO 测试前提；MinIO 运行在用户的 `192.168.100.128` 虚拟机，API endpoint 为 `http://192.168.100.128:9000`，私有 bucket 为 `ai-agent-artifacts`，凭证仅由本地环境变量提供。
- 现有数据库字段足以承载 `storageType + storageKey`；若设计审计未发现不可回滚的历史定位缺口，本阶段不新增 Artifact Ledger 表或公开 URL 字段。
- 前端生产代码、Runtime Event 顶层版本、Replay DTO、`ArtifactPreviewPolicy`、Renderer Registry 与 Reader 原则上保持不变，只增加必要的端到端回归配置。
- 不包含多租户治理、用户删除 UI、对象生命周期自动清理、CDN、长期签名 URL、大文件直传、对象存储集群运维或新的文件 Renderer。
