## Why

第一阶段已经让用户能够通过受控文件服务预览和下载真实 Artifact，但当前 Markdown 正文仍直接展开在文件卡内部，文件卡、网络请求、滚动和渲染职责混杂，长文排版、焦点恢复和移动端阅读体验也尚未达到可交付产品标准。现在需要在不改变 Artifact Ledger、存储隔离和 `artifact_read` 决策职责的前提下，建立可扩展的 Renderer 边界并先把 Markdown 阅读体验做完整，避免未来接入 JSON、纯文本、图片或对象存储时再次重写交付区。

## What Changes

- 为 Artifact 交付投影增加受控、版本化的预览描述，由后端统一声明预览内容形态和合同版本，并收敛 Live、最终 `fileList`、History Replay 与 metadata 的 capability 计算。
- 将 Artifact 内容访问从 React 文件卡中抽取为独立前端 Gateway 和可取消的请求状态机，统一处理加载、切换、关闭、过期响应和受控错误。
- 建立按 `preview.kind + schemaVersion` 选择实现的 Renderer Registry；本阶段只注册正式的 Markdown Renderer，未知内容形态或未知版本安全降级为通用文件卡与下载能力。
- 将正文预览迁移到独立阅读面板，文件卡只负责文件身份、状态和操作入口；完善桌面端、移动端、键盘、焦点和返回原会话位置的交互。
- 将 `SafeMarkdown` 保持为统一安全边界，并为 Artifact 长文提供标题层级、正文行宽、列表、引用、表格、代码块、目录、锚点和受控链接等专业排版能力。
- 将 Artifact 与 Markdown 阅读样式从重复的全局 CSS 中隔离，清理当前卡片内嵌预览和相关 demo 级样式。
- 为未来 JSON、纯文本、图片等 Renderer 和对象存储 Adapter 保留稳定扩展点，但本阶段不实现这些格式、不接入 OSS/S3/MinIO，也不引入持久化预览或下载 URL。

## Capabilities

### New Capabilities

- `artifact-preview-presentation-contract`: 后端拥有的 Artifact 预览描述、版本、capability 一致性和安全投影合同。
- `artifact-renderer-runtime`: 前端内容访问 Gateway、请求状态机、Renderer Registry、版本选择和未知格式降级规则。
- `markdown-artifact-reader`: 独立 Markdown 阅读面板、安全渲染、长文导航、排版、响应式、焦点与滚动体验。

### Modified Capabilities

无。当前 `openspec/specs/` 尚未包含已同步的 Artifact 主规格；本变更通过新的 capability 描述第二阶段增量，不改写 Ledger、文件存储或 Rich Tool 的既有权威职责。

## Impact

- 后端主要影响 `ArtifactDeliveryFile`、统一交付 Mapper、Artifact Content Access Service、Runtime Event / Replay Artifact payload 以及投影一致性测试；不新增数据库字段或表。
- 前端主要影响 runtime Artifact 类型和清洗逻辑、Artifact 文件卡与列表、`SafeMarkdown`、会话滚动协作和样式组织，并新增 Artifact Content Gateway、Reader 与 Renderer 目录。
- 可能增加用于标题锚点或 Markdown 结构处理的轻量前端依赖；必须继续使用安全解析和清洗链路，不允许任意 HTML、脚本或远程嵌入内容。
- 公共文件身份继续使用 `runId + artifactId`，内容继续从 `/api/v1/artifacts/...` 文件服务按用户动作获取；`storageKey`、`storageRef`、本地路径、对象 key、正文和持久化 URL 仍不得进入 Runtime Event、Replay 或长期前端状态。
- `artifact_read`、Artifact Ledger、`ArtifactContentStore` Port、DeepSearch 业务协议和普通/Rich Tool 运行过程 UI 不在本阶段重构范围内。
