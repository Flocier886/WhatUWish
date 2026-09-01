## 1. 历史展示领域适配

- [x] 1.1 将 Run 启动时的 queryText 保存到 Run 自身 ext，并确保完成更新不清空该事实；缺失的旧记录必须可被识别。
- [x] 1.2 审计并调整 ReplayProjector 的 artifact 可见性条件，确保它不再把存储引用写入前端候选 payload，且可见 artifact 不依赖下载地址才能回放。
- [x] 1.3 新增历史 Runtime Event v1 映射器，显式将回放时间线与 Run ledger 事实转换为完整、安全的历史事件 envelope。
- [x] 1.4 实现成功 Run 的最终结论 fallback、失败 Run 的单一 `RUN_FAILED` 终态和不完整历史标识。
- [x] 1.5 编写领域测试，覆盖 LLM/tool 顺序、artifact 白名单、失败终态、缺失 summary 兜底和 session/Run 关联字段。
- [x] 1.6 根据回放审计收敛内部模型：将误名的 `ReplayFactBundle` 重命名为 `RunReplayTimeline`，以强类型回放条目替换 `ReplayEvent`/`ReplayEventType` 及动态 `payload`，并删除无效的内部存储引用传播。
- [x] 1.7 更新回放投影与 Runtime Event v1 映射测试，验证强类型条目的 LLM/tool/artifact/终态语义、artifact 存储引用不传播以及缺失事实的受控降级。

## 2. 后端只读查询 API

- [x] 2.1 定义后端历史 Session、Run、Replay DTO，避免将 ledger entity 或领域回放时间线直接作为 HTTP 响应。
- [x] 2.2 实现 Runtime 历史查询应用服务，复用 LedgerQueryService 与 ExecutionReplayService，按精确 sessionId 组装列表、Session 详情和单 Run 详情。
- [x] 2.3 在 RuntimeEventController 增加三个只读历史端点、参数边界和不存在资源响应，不改变实时 SSE 与 legacy 路由。
- [ ] 2.4 编写 case/trigger 测试，覆盖 Session 隔离、空/不存在资源、DTO 安全性和 controller 响应契约。

## 3. 前端历史同步

- [x] 3.1 为历史 HTTP response 增加严格的前端解码与 Runtime Event v1 校验，映射为现有 SessionSummary、RunSummary、ConversationSnapshot 和 RunReplay。
- [x] 3.2 用正式 HTTP 实现 RuntimeEventApiDataSource 的会话列表、会话详情、Run 列表和单 Run Replay，并保留实时 SSE 行为不变。
- [x] 3.3 实现本地 pending Session 与远端持久化 Session 按 sessionId 合并，确保新增窗口的 UUID 与 Run 隔离不被覆盖。
- [ ] 3.4 补充前端单元测试，覆盖刷新后历史 hydrate、历史不订阅 SSE、失败不清空现有状态和多 Session 隔离。

## 4. 集成验证与交付

- [x] 4.1 运行受影响 Maven 模块的测试与编译，并修复本次变更引入的失败。
- [x] 4.2 运行前端测试、lint 和 production build，并修复本次变更引入的失败。
- [ ] 4.3 使用真实已完成的 ReAct Run 验证：刷新前端后能选择原 Session，恢复工具、artifact 与唯一最终结论；记录任何外部依赖阻塞。
- [ ] 4.4 复核 OpenSpec 规格、设计、任务与实现一致性，更新任务完成状态和验证记录。
