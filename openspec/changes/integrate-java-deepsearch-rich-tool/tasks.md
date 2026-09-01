## 进度

- [x] 1. 新建 Java Rich Tool 分流契约与 DeepSearch SSE 协议模型。
- [x] 2. 实现 Java HTTP SSE 客户端与 `DeepSearchTool`，生成受控最终 observation。
- [x] 3. 为 Tool Invocation Ledger 增加 `RUNNING -> 终态` 更新生命周期，且终态持久化后才发布事件。
- [x] 4. 将开发/测试配置切换为 `rich_python`，补充单元测试并验证编译。

## 后续阶段，不在本变更实施

- ToolProgressLedger、artifact 即时落账和 `TOOL_PROGRESS` Runtime Event。
- DeepSearch 专属 Replay projector、实时阶段/产物前端展示。
- 通用 Artifact Preview / Content API。
