# 持久化 Ledger 并增加 Session 账本设计

## 1. 设计目标
本次设计要解决两个问题：

- Ledger 从“已接入主链路的运行期记录能力”升级为“正式持久化的结构化事实底座”
- 在事实模型中补上 `session` 这一比 `run` 更高一级的聚合头

最终目标不是把数据简单写进数据库，而是建立一套可以长期支撑 `memory`、回放、会话管理和诊断分析的事实层。

## 2. 核心分层
Ledger 板块本次形成五类核心账本：

1. `session_ledger`
2. `run_ledger`
3. `llm_invocation_ledger`
4. `tool_invocation_ledger`
5. `artifact_ledger`

它们的关系如下：

- 一个 `session` 可以包含多次 `run`
- 一次 `run` 可以包含多次 `llm invocation`
- 一次 `run` 可以包含多次 `tool invocation`
- 一次 `run` 可以包含多个 `artifact`
- `artifact` 可以由 `run / llm / tool` 任一来源产生

## 3. Session 与 Run 的职责区分
这是本次改动里最重要的设计点。

### 3.1 Session 的定位
`sessionId` 表示一次持续性的会话容器，它承载的是跨多次执行的连续上下文。

它关注的问题是：

- 这个会话是谁的
- 属于哪个 Agent
- 最近一次问了什么
- 一共执行了多少次
- 最近一次活跃时间是什么时候
- 当前会话整体处于什么状态

它不是单次请求，也不是单次工具链路。

### 3.2 Run 的定位
`runId` 表示一次用户请求触发后的完整执行流程。

它关注的问题是：

- 这次请求从什么时候开始
- 成功还是失败
- 调用了哪些 LLM、哪些 Tool
- 产出了哪些关键结果
- 最终总结是什么

因此 `sessionId` 和 `runId` 必须分开，它们是不同维度：

- `sessionId` 是多轮连续会话维度
- `runId` 是单次请求执行维度

## 4. 数据模型设计

### 4.1 session_ledger
建议首期字段如下：

- `id`
- `session_id`
- `tenant_id`
- `user_id`
- `agent_id`
- `title`
- `status`
- `latest_request_id`
- `latest_query_text`
- `latest_summary_text`
- `run_count`
- `finished_run_count`
- `failed_run_count`
- `started_at`
- `last_active_at`
- `created_at`
- `updated_at`
- `ext_json`

设计说明：

- `title` 首期可为空，后续可由摘要策略补齐
- `status` 只保留基础状态，例如 `ACTIVE / COMPLETED / FAILED / ARCHIVED`
- `latest_summary_text` 先由每次 run 完成后的结果摘要回写
- `run_count / finished_run_count / failed_run_count` 为后续会话统计与筛选做准备

### 4.2 run_ledger
沿用当前 run 账本主体，但转为正式持久化字段：

- `id`
- `run_id`
- `session_id`
- `request_id`
- `trace_id`
- `tenant_id`
- `user_id`
- `agent_id`
- `trigger_source`
- `status`
- `started_at`
- `finished_at`
- `error_code`
- `error_message`
- `summary`
- `ext_json`
- `created_at`
- `updated_at`

### 4.3 llm_invocation_ledger
- `id`
- `llm_invocation_id`
- `session_id`
- `run_id`
- `request_id`
- `trace_id`
- `step_no`
- `scene`
- `provider`
- `model`
- `request_summary`
- `response_summary`
- `input_tokens`
- `output_tokens`
- `total_tokens`
- `latency_ms`
- `status`
- `started_at`
- `finished_at`
- `ext_json`
- `created_at`

### 4.4 tool_invocation_ledger
- `id`
- `tool_invocation_id`
- `tool_call_id`
- `session_id`
- `run_id`
- `request_id`
- `trace_id`
- `step_no`
- `tool_name`
- `tool_type`
- `tool_version`
- `request_summary`
- `response_summary`
- `latency_ms`
- `status`
- `error_code`
- `error_message`
- `started_at`
- `finished_at`
- `ext_json`
- `created_at`

### 4.5 artifact_ledger
- `id`
- `artifact_id`
- `session_id`
- `run_id`
- `request_id`
- `trace_id`
- `source_type`
- `source_id`
- `artifact_type`
- `artifact_name`
- `storage_type`
- `storage_ref`
- `content_summary`
- `mime_type`
- `size_bytes`
- `created_at`
- `ext_json`

## 5. 写入时机设计

### 5.1 会话开始或首次接触时
当主链路收到一次新的执行请求时：

- 如果 `sessionId` 不存在对应会话账本，则创建 `session_ledger`
- 如果已存在，则更新 `last_active_at`
- 回写 `latest_request_id`
- 回写 `latest_query_text`
- `run_count + 1`

### 5.2 Run 开始时
在一次执行正式启动时：

- 创建 `run_ledger`
- 写入 `runId / requestId / traceId / agentId / status=RUNNING`
- 保存开始时间

### 5.3 LLM / Tool 调用时
沿用当前已接入的 Ledger 注入点，但改为持久化写入：

- LLM 完成后写入 `llm_invocation_ledger`
- Tool 完成后写入 `tool_invocation_ledger`
- 必要时同步记录对应 `artifact_ledger`

### 5.4 Run 结束时
当一次执行完成、失败或中断时：

- 更新 `run_ledger.status`
- 回写 `finished_at`
- 回写 `summary / error_code / error_message`

同时更新 `session_ledger`：

- `last_active_at`
- `latest_summary_text`
- 成功时 `finished_run_count + 1`
- 失败时 `failed_run_count + 1`
- 根据结果更新 `status`

## 6. 查询能力设计
本次不做复杂的上层聚合 API，但至少需要具备以下查询能力。

### 6.1 Session 维度
- 按 `sessionId` 查询 Session 账本头信息
- 查询最近活跃 Session 列表
- 查询某个 Session 下的 Run 列表

### 6.2 Run 维度
- 按 `runId` 查询 Run 主记录
- 按 `runId` 聚合查询 LLM / Tool / Artifact 列表
- 组装单次执行的完整事实视图

### 6.3 后续 Memory 预留
面向 `memory` 预留最小读取接口：

- 按 `sessionId` 读取最近若干次 Run
- 按 `sessionId` 读取会话最近摘要和最近问题
- 按 `runId` 读取可沉淀的高价值 LLM / Tool / Artifact 事实

## 7. 持久化设计

### 7.1 领域层
新增或调整：

- `SessionLedgerEntity`
- `ISessionLedgerRepository`
- `SessionLedgerStatusEnum`
- 面向会话更新的命令对象和查询对象

保留并持久化现有：

- `RunLedgerEntity`
- `LlmInvocationLedgerEntity`
- `ToolInvocationLedgerEntity`
- `ArtifactLedgerEntity`

### 7.2 基础设施层
在 `infrastructure` 层新增：

- 五张表对应的 PO
- DAO 接口
- MyBatis Mapper XML
- 持久化适配器 Repository

### 7.3 索引建议
至少建立以下索引：

- `session_ledger.session_id` 唯一索引
- `run_ledger.run_id` 唯一索引
- `run_ledger.session_id`
- `llm_invocation_ledger.run_id`
- `tool_invocation_ledger.run_id`
- `artifact_ledger.run_id`
- 各表的 `request_id`
- 各表的 `trace_id`
- `session_ledger.last_active_at`

## 8. 主链路注入点调整
本次需要复查并补齐主链路中的必要注入位置，确保不会只记录局部事实。

重点检查：

- ReAct 执行链路是否在进入执行前创建/触达 Session 账本
- Workflow 执行链路是否在开始与完成时更新 Run / Session
- LlmExecutor 是否继续稳定带出 `sessionId / runId / requestId / traceId`
- DefaultToolRunner 是否继续稳定带出 `sessionId / runId / requestId / traceId`
- 结果总结、关键文本、关键产物是否回写到 Session / Run

## 9. 幂等与容错
Ledger 是基础设施能力，不能因为单次重复写入或偶发失败破坏主链路。

本次建议：

- Session 创建支持按 `sessionId` 幂等 upsert
- Run 创建支持按 `runId` 幂等写入
- Invocation 与 Artifact 继续保留幂等键策略
- Ledger 写入异常记录日志，但默认不阻断主业务执行

## 10. 与 Memory 的边界
本次变更后，Ledger 与 Memory 的边界应明确为：

- Ledger 负责记录原始结构化事实
- Memory 负责从事实中提取可保留、可压缩、可召回的内容

也就是说，Memory 不应该直接依赖某个运行节点的临时上下文，而应该主要从 Session + Run + Invocation + Artifact 的持久化事实中整理素材。

## 11. 当前阶段刻意不做的复杂点
为控制复杂度，本次暂不引入以下设计：

- 每个 Tool 一张独立专属结果表
- 复杂的 Session 摘要生成工作流
- 独立的 Replay Projector 注册体系
- 面向前端的完整会话历史聚合 DTO 系统
- 复杂归档、冷热分层、批量迁移能力

这些能力后续都可以建立在本次五账本结构之上演进。

## 12. 设计结论
这次改动的核心，不是“再多加一张表”，而是把 Ledger 从“单次运行记录”提升为“会话级事实底座”。

做完之后，项目会得到一个更稳定的中台结构：

- `session` 负责跨多次执行的会话头
- `run` 负责单次请求执行
- `llm / tool / artifact` 负责细粒度事实
- `memory` 未来从这些事实中提炼记忆

这会让后续开发顺序更自然，也能显著降低 Memory 和 Replay 阶段的返工概率。
