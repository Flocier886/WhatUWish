# Ledger 结构化执行事实账本模块设计

## 1. 设计目标
Ledger 模块的定位是“Agent 执行事实中心”。

它不负责直接驱动业务决策，也不试图一开始就承接所有分析能力；它的职责是把运行过程中重要且可复用的事实稳定记录下来，并以清晰结构对外提供查询与组装能力。

本次设计重点解决三个问题：

- 账本数据不能再全部混在一个 entity 里
- 记忆与回放未来都要以 ledger 为事实源头
- 当前阶段要控制复杂度，避免过早复制隔壁项目的全部设计

## 2. 总体思路

### 2.1 模块定位
Ledger 是一个独立边界上下文，位于运行时链路与上层能力之间：

- Runtime 负责执行
- Ledger 负责沉淀结构化事实
- Memory 负责从 Ledger 提取、整理、压缩、沉淀记忆
- Replay 负责从 Ledger 重建执行过程视图
- Billing/Analytics 负责在 Ledger 基础上做衍生统计

也就是说：

- `ledger` 是事实源
- `memory` 是事实消费者和加工者
- `replay` 是事实重组者
- `billing` 是事实统计者

## 3. 为什么不用单一通用实体
当前或旧版思路是用一个统一事实表，再通过 `factType` 区分记录类型。这个方案的问题在于：

- LLM、Tool、Run、Artifact 的字段结构差异很大
- 不同类型记录的写入时机、查询维度、保留策略不同
- 未来 memory 和 replay 需要读取明确语义，而不是解析大而杂的 payload
- 当 richer tool output 增加时，单表会持续膨胀

因此本次建议采用“统一账本领域 + 多账本隔离存储”的方式。

## 4. 首期目标架构

### 4.1 核心账本
首期只落地四类账本：

#### 4.1.1 Run Ledger
记录一次完整会话中的某次执行主过程，用来承接“这一次执行发生了什么”的顶层视角。

建议保存：

- `runId`
- `sessionId`
- `requestId`
- `traceId`
- `agentId`
- `tenantId`
- `userId`
- `triggerSource`
- `status`
- `startedAt`
- `finishedAt`
- `errorCode`
- `errorMessage`
- `summary`
- `extJson`

Run Ledger 是所有子账本的主关联中心。

#### 4.1.2 Llm Invocation Ledger
记录一次 LLM 调用事实。

建议保存：

- `llmInvocationId`
- `runId`
- `sessionId`
- `requestId`
- `traceId`
- `stepNo`
- `provider`
- `model`
- `promptTemplateId` 或 prompt 摘要
- `requestSummary`
- `responseSummary`
- `inputTokens`
- `outputTokens`
- `totalTokens`
- `latencyMs`
- `status`
- `startedAt`
- `finishedAt`
- `artifactRef`
- `extJson`

#### 4.1.3 Tool Invocation Ledger
记录一次 Tool 调用事实。

建议保存：

- `toolInvocationId`
- `runId`
- `sessionId`
- `requestId`
- `traceId`
- `stepNo`
- `toolName`
- `toolType`
- `toolVersion`
- `requestSummary`
- `responseSummary`
- `latencyMs`
- `status`
- `startedAt`
- `finishedAt`
- `errorCode`
- `errorMessage`
- `artifactRef`
- `extJson`

#### 4.1.4 Artifact Ledger
记录执行过程中产出的关键产物，不要求所有内容都直接入库，但要留下引用和摘要。

建议保存：

- `artifactId`
- `runId`
- `sessionId`
- `requestId`
- `traceId`
- `sourceType`
- `sourceId`
- `artifactType`
- `artifactName`
- `storageType`
- `storageRef`
- `contentSummary`
- `mimeType`
- `size`
- `createdAt`
- `extJson`

Artifact 可以来自：

- LLM 输出
- Tool 输出
- 中间计划
- 会话总结
- 生成文件
- 记忆候选片段

## 5. 统一关联键设计
虽然存储上要隔离，但账本之间必须可以稳定串起来。

首期统一关联键建议如下：

- `sessionId`：同一会话范围
- `runId`：同一次执行范围
- `requestId`：同一次请求范围
- `traceId`：同一条追踪链路范围
- `stepNo`：同一次执行中的步骤顺序
- `sourceType + sourceId`：标识账本来源

建议关系如下：

- 一个 `session` 可以包含多个 `run`
- 一个 `run` 可以包含多个 `llm invocation`
- 一个 `run` 可以包含多个 `tool invocation`
- 一个 `run` 可以关联多个 `artifact`
- 一个 `artifact` 可以由某次 `llm invocation` 或 `tool invocation` 产生

## 6. 领域结构建议
建议保持一个统一的 `ledger` 边界上下文，但内部拆分子域结构：

```text
com.flocier.domain.ledger
├── run
│   ├── model
│   ├── repository
│   └── service
├── llm
│   ├── model
│   ├── repository
│   └── service
├── tool
│   ├── model
│   ├── repository
│   └── service
├── artifact
│   ├── model
│   ├── repository
│   └── service
├── query
│   ├── model
│   └── service
└── support
    ├── ids
    ├── trace
    └── ext
```

这样做的目的不是为了“包分得好看”，而是为了确保后续每类账本都能独立演进。

## 7. 统一写入接口设计

### 7.1 写入原则
- Runtime 不直接依赖底层表结构
- Runtime 只负责把关键事实提交给 Ledger
- Ledger 负责把事实路由到对应账本
- 每类账本保留自己的校验规则和写入规则

### 7.2 建议服务接口
首期可以提供一个门面服务，例如：

- `LedgerRecordingService`

对外提供：

- `recordRunStarted(...)`
- `recordRunFinished(...)`
- `recordLlmInvocation(...)`
- `recordToolInvocation(...)`
- `recordArtifact(...)`

这样可以兼顾统一入口与内部隔离。

## 8. 统一查询接口设计
Memory 和 Replay 不应该直接依赖底层 repository 细节。

因此首期建议增加统一查询缝合层：

- `LedgerQueryService`

建议先支持以下能力：

- 按 `runId` 查询一次执行的完整事实集合
- 按 `sessionId` 查询会话下的执行列表
- 按 `traceId` 查询链路明细
- 查询某次执行的 LLM 调用记录
- 查询某次执行的 Tool 调用记录
- 查询某次执行的 Artifact 列表

统一查询层的意义在于：

- 未来 memory 模块从这里取原始事实
- 未来 replay 模块从这里组装回放数据
- 未来对外接口不需要暴露底层账本细节

## 9. Memory 接入策略
Memory 模块未来会消费 Ledger，但本次不直接实现完整记忆。

本次只预留两个方向：

- 可按 `sessionId/runId` 拉取高价值事实
- 可按事实类型筛选候选内容，例如 LLM 总结、Tool 结果、产物摘要

推荐未来的方式是：

- Ledger 记录原始执行事实
- Memory 基于规则或策略抽取可记忆内容
- Memory 自己维护记忆投影，不和 Ledger 混存

避免出现“记忆记录”和“运行事实记录”双向混杂。

## 10. Replay 接入策略
Replay 的目标不是百分百重放运行环境，而是重建“当时发生了什么”。

因此本次只需要保证：

- 账本之间能通过 `runId/sessionId/traceId` 串联
- 关键步骤有顺序信息
- LLM、Tool、Artifact 能关联回执行上下文

未来 Replay 可以从 `LedgerQueryService` 构建：

- 执行步骤时间线
- 某次步骤的输入输出摘要
- 相关产物清单
- 错误与中断位置

## 11. 对 Tool 扩展复杂度的控制
隔壁项目里有 richer tool output 的专门读写器和部分工具专属结构化输出表，但这不是“每个 Tool 都必须单独建表”。

当前阶段建议：

- 所有 Tool 先统一进入 `Tool Invocation Ledger`
- Tool 的详细输入输出先保存在摘要 + `artifactRef` + `extJson`
- 仅当某个 Tool 的结构化产物长期高价值且查询频繁时，再为它增加扩展表

可预留扩展能力：

- `tool_output_extension` 风格接口
- 面向特定工具的附属 repository

但本次不实现整套 richer tool schema。

## 12. 持久化建议
首期即使暂时保留内存仓储验证闭环，也要按正式多账本模型设计接口。

建议未来表结构至少分为：

- `ledger_run`
- `ledger_llm_invocation`
- `ledger_tool_invocation`
- `ledger_artifact`

必要索引建议：

- `session_id`
- `run_id`
- `trace_id`
- `request_id`
- `started_at` 或 `created_at`
- `source_type + source_id`

## 13. 幂等与可靠性
Ledger 是基础设施型能力，写入必须考虑重试和补偿。

建议：

- 每类写入都支持幂等键
- 同一 run 的阶段性事件应避免重复写入
- 记录失败不阻断主执行链路，但必须可观测
- 错误日志必须带 `runId`、`traceId`、`sessionId`

## 14. 当前阶段不必引入的复杂点
以下内容建议暂时空置：

- 独立的 session summary ledger
- replay projector 注册体系
- 每个 rich tool 的专属输出表
- 面向前端历史页面的复杂 DTO 组装层
- 完整的价格快照与财务结算体系
- 全量执行中心式超大 Ledger 编排模型

这些不是不能做，而是当前阶段收益不如先把四个核心账本做稳。

## 15. 推荐落地顺序
1. 先把当前统一事实 entity 方案重构为四类账本模型
2. 补齐 `runId/sessionId/requestId/traceId/stepNo` 关联结构
3. 建立统一写入门面
4. 建立统一查询门面
5. 先接入稳定的 LLM 与 Tool 链路
6. 增加关键 Artifact 记录
7. 为 Memory 和 Replay 暴露消费缝合点

## 16. 设计结论
本次 Ledger 改造的核心不是“多建几张表”，而是明确平台运行事实的结构边界。

最终形态应该是：

- `ledger` 负责记录事实
- `memory` 负责提炼事实
- `replay` 负责重组事实
- `billing` 负责统计事实

这样才能让后续模块建立在一个稳定、清晰、可扩展的执行事实基础上。
