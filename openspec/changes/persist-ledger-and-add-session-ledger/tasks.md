# 持久化 Ledger 并增加 Session 账本任务拆解

## 进度
- [ ] 1. 增加 Session 账本领域模型
- [ ] 2. 将五类账本接入 MySQL 持久化
- [ ] 3. 补齐主链路中的 Session / Run 写入与回写
- [ ] 4. 增加 Session 维度查询能力
- [ ] 5. 补齐测试与开发期验证日志

## 1. 增加 Session 账本领域模型
- [ ] 新增 `SessionLedgerEntity`
- [ ] 新增 Session 状态枚举和值对象
- [ ] 新增 `ISessionLedgerRepository`
- [ ] 设计会话创建、会话更新、会话查询相关命令/结果对象
- [ ] 为核心字段补充必要中文注释，明确 `sessionId` 与 `runId` 的不同职责

## 2. 将五类账本接入 MySQL 持久化
- [ ] 设计并创建五张表：
  - [ ] `session_ledger`
  - [ ] `run_ledger`
  - [ ] `llm_invocation_ledger`
  - [ ] `tool_invocation_ledger`
  - [ ] `artifact_ledger`
- [ ] 为五张表补齐主键、唯一键、普通索引和时间字段
- [ ] 新增五类 PO 对象
- [ ] 新增 DAO 接口
- [ ] 新增 MyBatis Mapper XML
- [ ] 新增基础设施层 Repository 适配实现
- [ ] 校验现有仓储实现是否仍只停留在内存版本，保留或替换其职责

## 3. 补齐主链路中的 Session / Run 写入与回写
- [ ] 在执行入口创建或更新 `session_ledger`
- [ ] 在 Run 开始时创建 `run_ledger`
- [ ] 在 Run 完成时回写 `run_ledger` 状态、总结、结束时间
- [ ] 在 Run 完成或失败时回写 `session_ledger` 的最近摘要、最近活跃时间和统计字段
- [ ] 复查 ReAct 主链路是否带出完整的 `sessionId / runId / requestId / traceId`
- [ ] 复查 Workflow 主链路是否带出完整的 `sessionId / runId / requestId / traceId`
- [ ] 复查 `LlmExecutor` 的账本写入是否正确落到当前 Run
- [ ] 复查 `DefaultToolRunner` 的账本写入是否正确落到当前 Run
- [ ] 复查关键产物是否能稳定落到 `artifact_ledger`

## 4. 增加 Session 维度查询能力
- [ ] 增加按 `sessionId` 查询会话账本头的能力
- [ ] 增加按 `sessionId` 查询关联 Run 列表的能力
- [ ] 增加最近活跃 Session 列表查询能力
- [ ] 在 `LedgerQueryService` 中补齐 Session 聚合查询入口
- [ ] 为后续 Memory 预留“按 Session 提取事实”的最小接口

## 5. 补齐测试与开发期验证日志
- [ ] 新增 `SessionLedger` 领域测试
- [ ] 新增五类 Repository 持久化测试
- [ ] 新增 Session + Run 聚合查询测试
- [ ] 补齐 ReAct 链路的 Ledger 集成测试
- [ ] 补齐 Workflow 链路的 Ledger 集成测试
- [ ] 增加开发期关键日志，便于观察 Session / Run / Invocation / Artifact 的写入情况
- [ ] 验证 `sessionId` 与 `runId` 分离后，日志与落库结果是否符合预期

## 当前阶段刻意不做
- [ ] 不为每个 Tool 单独建立专属结果表
- [ ] 不实现完整的 Memory 模块
- [ ] 不实现完整的 Replay 聚合视图
- [ ] 不做前端会话历史页面
- [ ] 不做复杂的归档与冷热分层

## 完成标准
- [ ] 五类账本都已具备正式持久化能力
- [ ] `sessionId` 和 `runId` 已在主链路中稳定分离
- [ ] ReAct 与 Workflow 两条主链路都能正确写入 Session / Run / LLM / Tool / Artifact
- [ ] 可以按 Session 查询会话头和关联 Run
- [ ] 后续 Memory 开发可以直接以 Ledger 为事实源继续推进
