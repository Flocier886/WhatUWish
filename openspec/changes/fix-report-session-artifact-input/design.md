## Context

`ReportInputArtifactResolver` 已通过 Artifact Ledger 校验输入文件是否真实、可见、可读、属于 output 且处于给定大小预算内，但额外要求 Artifact 的 `runId` 必须等于当前 Report Run。真实连续会话证明这会拒绝“上一轮已生成 Markdown，下一轮要求整理成 HTML”的正常交付流程。

`ArtifactReadAccessResolver` 已使用 session 级准入，说明 Artifact Ledger 的 `runId` 仍用于保留来源事实，不等同于所有内部 Agent 再利用的访问边界。Report 仍必须由 Java 解析内部 locator 后才调用 Python。

## Goals / Non-Goals

**Goals:**

- 对模型显式指定的 `inputArtifactIds`，允许同一 session 的历史 Run 文本输出作为 Report 输入。
- 保留 session、可见性、软删除、output 角色、文本类型、单文件与总预算、服务端 locator 解析的现有安全边界。
- 保持当前 Run 作为 Report 输出、Tool Invocation 和运行事件的归属；输入 Artifact 保持原始 Run 的账本来源。
- 通过测试区分同 session 跨 Run 成功与跨 session 拒绝。

**Non-Goals:**

- 不允许跨 session、跨用户或未来跨租户的 Artifact 读取。
- 不将 `storageKey`、`storageType` 或路径暴露给模型、前端或 Python 可控参数。
- 不将自动输入候选发现扩展为扫描全部历史 Artifact。
- 不修改 Artifact Storage、数据库表、Python Report 服务、Live/Replay 协议或前端状态机。

## Decisions

### 1. 显式引用采用 session 级准入，不迁移或复制 Artifact

`ReportInputArtifactResolver` 移除当前 Run 相等性判断，仅要求 `context.sessionId == artifact.sessionId`，并继续执行已有的可见性、角色、大小和文本类型校验。

理由：用户已在同一会话发起连续任务；Artifact Ledger 的来源 Run 需要保留用于血缘与回放，但不应阻碍同一会话内的再加工。复制或重新登记 Artifact 会制造重复文件和错误来源关系。

替代方案是继续依赖 Ledger Memory 摘要。拒绝，因为摘要受预算裁剪且不是完整交付内容的权威来源。

### 2. 自动候选发现保持当前 Run 限制

当模型未传 `inputArtifactIds` 时，`ReportInputArtifactCandidateResolver` 仍仅从当前 Run registry 发现 DeepSearch 材料。只有模型通过已有 observation/记忆明确传入 Artifact ID 时，才触发同 session 历史解析。

理由：解决连续交付，不引入“Report 自动从会话历史任意挑选文件”的不可预测行为，也不会把过往材料无意注入 Python。

### 3. 用最小测试覆盖授权语义

在现有 `ReportInputArtifactResolver` 测试中构造相同 session、不同 Run 的文本 Artifact 并断言成功；构造不同 session Artifact 并断言仍为 `report_input_forbidden`。保留软删除、非 output、格式不支持和预算约束的既有测试。

理由：这次错误是一个单一准入谓词过窄，不需要新增公共授权抽象或更改 Artifact 存储代码。

## Risks / Trade-offs

- [同一 session 被视为可信工作空间，但未来不是多用户授权边界] → 继续只使用 Artifact Ledger 解析，未来由认证主体/项目/租户规则替换 session 级本地可信语义。
- [模型可能传入同 session 的无关历史 Artifact] → 保持显式 ID、文本/大小预算与 Report task 约束；自动候选仍只取当前 Run。
- [回归时误扩大到普通 `artifact_read`] → 本变更只修改 Report 输入解析器；普通工具和用户文件访问 API 不改。
