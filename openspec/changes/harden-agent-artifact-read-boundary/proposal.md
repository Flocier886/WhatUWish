## Why

当前 `artifact_read` 以普通 Python Tool 直通运行：LLM 可传入、也会从 observation 中收到 `storageType` 与 `storageKey`。真实 ReAct 运行已出现模型重复复制内部 locator 并反复读取同一 Artifact 的问题，既浪费步骤，也破坏 Artifact 的授权和存储隔离边界。

现在需要将 Agent 侧 Artifact 正文读取收口为由 Java 依据 Ledger 授权、再私下调用 Python 存储读取的受控能力，使模型只围绕稳定 `artifactId` 与受限正文片段决策。

## What Changes

- 新增受控的 Agent Artifact 读取能力：LLM 仅可传入 `artifactId`、`offset` 与 `limit`。
- Java 侧依据当前 Session、可见性、角色、软删除、文本类型和读取预算解析 Artifact，并私下向 Python 传递 locator。
- 调整 Python `artifact_read` 为内部存储读取端点，不再将 `storageType`、`storageKey` 或路径回显至 LLM observation / 结构化输出。
- 保持现有 Artifact Content API、Artifact Ledger、Runtime Event、Replay 与前端文件访问合同不变。
- 补充 Local 与 S3/MinIO Artifact、越权/软删除/非文本失败、locator 注入拒绝及 ReAct observation 清洗的定向回归。

## Capabilities

### New Capabilities

- `agent-artifact-read-boundary`: 为 ReAct 提供基于 Artifact Ledger 的受控正文读取能力，并隔离内部存储定位信息。

### Modified Capabilities

- 无。

## Impact

- 影响 Java 工具装配、Artifact Ledger 查询与 Python Tool 调用适配。
- 影响 Python `artifact_read` 参数及其 LLM 可见输出合同；Python 内部存储读取仍支持 Local/S3-compatible Backend。
- 不修改前端 API、数据库表结构、Rich Tool SSE 协议或默认 ReAct Prompt。
