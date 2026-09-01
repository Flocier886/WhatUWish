## Why

当前项目已经具备真实 Artifact 的稳定本地存储、显式声明、统一落账、LLM 同 Run 按需读取，以及 Runtime Event / History Replay 元数据投影。但当前 Rich Tool 分支提交前仍有若干运行时语义未收口：真实产物准入与最终交付选择需要端到端验证，软删除状态尚未成为一致的可用性边界，且 Java 侧存在错误复用 Agent `artifact_read` 协议读取正文的半成品路径。

本变更在不提前建设 OSS、文件服务或文件预览 UI 的前提下，完成 Artifact Runtime 的完整性收口，使下一阶段可以直接在可靠的 Artifact 事实模型上建设用户交付能力。

## What Changes

- 明确并固化真实 Artifact 的准入边界：只有工具显式声明的 `artifacts`、`generatedArtifacts` 或结构化 map 型 `artifactRefs` 可进入运行时 registry 与 `artifact_ledger`；普通 observation、工具结果、LLM 文本和 `artifact_read` 读取结果不得形成伪产物。
- 收口工具产物元数据职责，要求产出工具提供可读的 `contentSummary`、角色、可见性、来源、MIME、大小和稳定存储引用；Java 侧不猜测正文来生成摘要。
- 校验并统一实时最终结果与 History Replay 的 Artifact Selection：仅可见的 `output` Artifact 能成为最终交付候选，显式选择优先，受控回退规则一致，过程 `ARTIFACT_CREATED` 与最终交付选择保持不同语义。
- 将软删除 Artifact 作为不可读、不可交付、不可回退选择的事实边界；本次不增加清理调度或对象存储迁移。
- **BREAKING（内部运行时）** 删除或收缩 `ArtifactRuntimeReadService` / `PythonArtifactStorageGateway` 中错误地从 Agent `artifact_read` 结构结果取得正文预览的路径。保留 Artifact 引用解析；用户正文预览和下载留待文件服务版本通过独立协议实现。
- 增加 Java、Python 与真实 ReAct 回归测试，覆盖 DeepSearch、`web_fetch`、脚本产物、重复声明、失败落盘、最终选择、Replay 和删除状态。

## Capabilities

### New Capabilities

- `artifact-runtime-integrity`: 定义真实 Artifact 的准入、元数据职责、可用性、最终交付选择、历史回放与 Agent 读取边界，并约束当前 Rich Tool 分支的 Artifact Runtime 验收。

### Modified Capabilities

- 无。`openspec/specs/` 当前没有已同步的主规格；本次以新规格记录当前收口后的正式契约。

## Impact

- Java：`runtime.artifact`、`DefaultToolRunner`、Artifact ledger recorder/read model、最终结果与 History Replay 投影，以及相应领域测试。
- Python：Artifact descriptor 生成工具及其测试，重点是 `web_fetch`、`artifact_save`、`file_write`、`skill_script_runner` 和 `artifact_read` 的边界回归。
- 文档：更新 Artifact 后续交接说明，明确本分支完成的运行时闭环与后续文件服务/OSS、下载、预览和前端渲染的边界。
- 数据库：预期不新增表或字段；复用已有 `artifact_ledger` 元数据和软删除字段。若审计发现现有字段不能表达本规格，再单独提出最小迁移，不在提案中预设表结构扩张。
