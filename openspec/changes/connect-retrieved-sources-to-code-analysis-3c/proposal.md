## Why

3A/3B 已能分析会话上传文件，但 `web_fetch` 保存的网页正文和 DeepSearch 来源包尚不能作为显式授权的代码分析输入。现有 `web_fetch` 还把内部存储定位信息交给 Agent，并建议一条实际上被拒绝的正文读取路径，导致检索到分析的链路断开。

## What Changes

- 允许 Agent 按 Artifact ID 选择同会话可见的 `web_fetch` 网页正文和 DeepSearch 来源包，交给 `code_execution` 或 `code_interpreter` 分析。
- 在 DeepSearch 的 Agent observation 中提供已交付来源包 ID，使模型能够实际选择它。
- 在 Java 材料入口校验来源并物化到会话工作区，沿用 3A/3B 现有输入授权、沙箱和产物交付机制。
- 允许 `artifact_read` 按 ID 分段读取受支持的网页来源正文；修正 `web_fetch` observation，避免暴露存储定位信息。
- 验证跨 Run、软删除、越权、不可用内容、分析产物与回放。

## Capabilities

### New Capabilities

- `retrieved-source-analysis`: 现有检索来源按会话授权进入代码分析工作区，并保留可追溯的来源 ID。

### Modified Capabilities

无。

## Impact

Java Artifact 读取和材料文件解析、3A/3B 工具公开参数、Python `web_fetch` observation 及相关测试。沿用既有 Artifact Ledger、Content Store、Runtime Event/Replay 和沙箱；不引入新搜索 Provider、平台原生检索或数据库结构。
