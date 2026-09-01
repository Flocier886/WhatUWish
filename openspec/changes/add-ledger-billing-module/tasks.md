# Ledger 结构化执行事实账本模块任务拆解

## 进度
- [x] 1. 重构 Ledger 领域模型为分账本结构
- [x] 2. 建立统一关联键与查询模型
- [x] 3. 建立统一写入门面与仓储接口
- [x] 4. 接入 LLM 与 Tool 执行事实记录
- [x] 5. 接入 Run 与 Artifact 账本记录
- [x] 6. 为 Memory 与 Replay 预留消费能力
- [ ] 7. 补齐持久化实现与测试

## 任务详情

### 1. 重构 Ledger 领域模型为分账本结构
- [x] 盘点当前 `ledger` 模块中统一 entity、统一 repository、统一 service 的现状
- [x] 明确需要保留、迁移、废弃的现有模型
- [x] 在领域层拆分四类核心账本模型：
  - `RunLedger`
  - `LlmInvocationLedger`
  - `ToolInvocationLedger`
  - `ArtifactLedger`
- [x] 为每类账本定义自己的实体、值对象、状态枚举和校验规则
- [x] 明确 Ledger 是“执行事实中心”而不是“金钱账本中心”

### 2. 建立统一关联键与查询模型
- [x] 在四类账本中统一补齐关联字段：
  - `sessionId`
  - `runId`
  - `requestId`
  - `traceId`
  - `stepNo`
- [x] 明确 `sourceType + sourceId` 的来源标识规则
- [x] 设计一次执行的聚合查询模型，支持按 `runId` 拼装完整事实集合
- [x] 设计按 `sessionId`、`traceId` 查询执行历史的模型
- [x] 为后续 replay 预留步骤时间线所需字段

### 3. 建立统一写入门面与仓储接口
- [x] 定义统一写入门面，例如 `LedgerRecordingService`
- [x] 设计首期写入接口：
  - `recordRunStarted`
  - `recordRunFinished`
  - `recordLlmInvocation`
  - `recordToolInvocation`
  - `recordArtifact`
- [x] 为四类账本分别定义 repository 接口，而不是继续共用一个泛化 repository
- [x] 定义幂等键规则，避免重试时产生重复记录
- [x] 保证 ledger 写入失败可观测，但不阻断主执行链路

### 4. 接入 LLM 与 Tool 执行事实记录
- [x] 梳理当前 LLM 调用链路的记录接入点
- [x] 将 LLM 相关事实写入 `LlmInvocationLedger`
- [x] 梳理当前 Tool 调用链路的记录接入点
- [x] 将 Tool 相关事实写入 `ToolInvocationLedger`
- [x] 对调用状态、耗时、摘要、错误信息做统一归档
- [x] 校验 LLM/Tool 记录能通过 `runId` 与 `traceId` 串起来

### 5. 接入 Run 与 Artifact 账本记录
- [x] 在一次完整执行开始时写入 `RunLedger`
- [x] 在执行完成、失败或中断时更新 `RunLedger` 状态
- [x] 识别首期需要记录的关键产物：
  - LLM 输出摘要
  - Tool 输出摘要
  - 计划结果
  - 最终响应
  - 生成文件引用
- [x] 将关键产物写入 `ArtifactLedger`
- [x] 建立 `ArtifactLedger` 与 LLM/Tool/Run 的关联关系

### 6. 为 Memory 与 Replay 预留消费能力
- [x] 设计统一查询服务，例如 `LedgerQueryService`
- [x] 支持最小可用查询：
  - 查询某次 run 的完整事实集合
  - 查询某次 run 的 LLM 记录
  - 查询某次 run 的 Tool 记录
  - 查询某次 run 的 Artifact 列表
  - 查询某个 session 的执行历史
- [x] 为后续 Memory 模块预留“按类型提取高价值事实”的查询入口
- [x] 为后续 Replay 模块预留“按时间线重建执行过程”的查询入口
- [x] 不在本阶段实现完整 memory/replay 模块本体

### 7. 补齐持久化实现与测试
- [ ] 将当前实现适配到正式的多账本持久化结构
- [ ] 至少规划以下持久化对象或表：
  - `ledger_run`
  - `ledger_llm_invocation`
  - `ledger_tool_invocation`
  - `ledger_artifact`
- [ ] 为常用查询字段建立索引：
  - `session_id`
  - `run_id`
  - `trace_id`
  - `request_id`
- [ ] 补齐领域层单元测试
- [ ] 补齐 repository 适配测试
- [ ] 补齐 LLM 链路集成测试
- [ ] 补齐 Tool 链路集成测试
- [ ] 补齐一次完整 run 的查询验证测试

## 当前阶段刻意不做
- [ ] 不做每个 Tool 的专属结构化扩展表
- [ ] 不做完整 session summary ledger
- [ ] 不做复杂 replay projector 机制
- [ ] 不做完整 billing/settlement 体系
- [ ] 不做前端历史视图 DTO 体系

## 实施建议顺序
1. 先改模型，不要先补功能细节
2. 先把 LLM 和 Tool 两条最稳定链路接入
3. 再补 Run 与 Artifact，形成最小闭环
4. 最后再补查询、持久化和测试

## 完成标准
满足以下条件时，可认为本次 Ledger 改造具备进入后续扩展阶段的基础：

- 四类核心账本模型已经隔离清晰
- LLM、Tool、Run、Artifact 能围绕 `runId/sessionId/traceId` 互相关联
- 统一查询入口可以组装一次完整执行的事实视图
- 后续 Memory 模块可以从 Ledger 提取高价值事实
- 后续 Replay 模块可以据此重建执行时间线
