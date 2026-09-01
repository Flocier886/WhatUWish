## Why

当前 `report_tool` 对显式传入的 `inputArtifactIds` 同时要求 Artifact 属于当前 `sessionId` 和当前 `runId`。这与连续 Agent 任务的实际语义不一致：同一会话中的后续 Run 应能在受控条件下将前一 Run 已交付的文本 Artifact 加工为新的报告。真实验收已证明该限制会触发 `report_input_forbidden`，迫使 Agent 仅凭摘要记忆改走 `artifact_save` 兜底，无法稳定复用完整原始材料。

## What Changes

- 调整 Report 输入 Artifact 的授权范围：模型显式传入的 Artifact 在同一 session 内、满足现有可见性/输出类型/文本格式/大小预算条件时，可来自历史 Run。
- 保留 Artifact Ledger 作为唯一准入来源；Python 仍只能接收 Java 解析后的私有输入 descriptor，不能自行查询账本、枚举 Artifact 或使用模型提供的存储 locator。
- 保持 Report 自动候选发现仅优先当前 Run 的 DeepSearch 材料，避免未显式引用时自动吸入历史会话文件。
- 补充跨 Run 放行与跨 session 拒绝的定向回归，并通过真实连续会话验证 Report 直接交付 HTML Artifact。

## Capabilities

### New Capabilities

- `report-session-artifact-input`: 定义 Report Rich Tool 对同一会话历史文本 Artifact 的受控再加工能力。

### Modified Capabilities

- 无。

## Impact

- 受影响代码：`ReportInputArtifactResolver` 及其定向测试；必要时补充 Report Tool 测试。
- 不修改 Artifact Storage、Artifact Ledger 表、对象存储、Python Report 服务、Live/Replay 协议或前端 Renderer。
- 不改变跨 session、软删除、不可见、非 output、非文本、超预算 Artifact 的拒绝语义。
