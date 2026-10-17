## Context

当前主 ReAct 在 `AgentContext.memory` 中逐条追加 USER、ASSISTANT 和 TOOL 消息，但普通轮次仅在工作流成功收口后调用 `persistTurn()`。运行中压缩会即时调用 `replaceReadyProjection()`，将旧 READY 轮次失效并写入新的完整投影。因此，中断可能丢失上次压缩之后的消息。新版 master 的普通轮次仍偏向成功收口写入；本变更有意调整这一处时机，其余消息结构和压缩算法继续沿用已经落地的 master 风格实现。

现有 `ai_agent_working_memory_turn/message/compaction` 三表已经具有 BUILDING、READY、INVALID 状态，轮次请求唯一约束和轮次内消息序号唯一约束。本项目本地单用户运行，`runId` 为字符串；Ledger 保存运行事实，工作记忆保存下次模型调用可见的消息投影，Artifact 保存产物。本阶段保留 SummaryAgent、现有前端合同和压缩触发条件。

## Goals / Non-Goals

**Goals:**

- 主 ReAct 每次产生新消息后，先提交工作记忆消息，再将其加入可续接的内存上下文；普通成功收口只确认轮次状态。
- 中断后保留已提交进度，后续新 Run 可加载安全的消息前缀；不能因未完成工具调用向模型注入非法消息链。
- 压缩事务覆盖本次 Run 已提交的 BUILDING 消息，成功后从新投影继续增量写入，不改变微压缩、摘要和裁剪算法。
- 维持现有 Ledger、Artifact、Live SSE 和 Replay 的权威边界，并明确能保证的展示顺序。

**Non-Goals:**

- 不实现同一 Run 的自动断点续执行、工具副作用重放或跨服务分布式事务。
- 不实现用户偏好、旧记忆查询、Skill 沉淀，也不移除 SummaryAgent。
- 不改动模型调用和工具执行器内部独立发布的 Ledger/过程事件；本阶段不承诺所有过程事件均晚于工作记忆提交。

## Decisions

1. **沿用三表，以 BUILDING 记录未完成增量。** 首条新消息在一个本地事务内创建 BUILDING 轮次并插入 `memory_message`；后续逐条追加，更新消息数和 token 估算。旧 READY 轮次照常参与加载。正常成功收口将当前 BUILDING 改为 READY；异常或步数耗尽保留 BUILDING 原样，不能标成成功。无新增消息时不创建空轮次。相比新增事件表，这直接复用现有投影结构和索引。
2. **消息保存与 ReAct 追加共用一条入口。** 冷启动 Ledger 过渡 USER、当前 USER、模型 ASSISTANT（含工具调用）及每条最终 TOOL observation，按生成顺序先通过 Repository 写入，再调用 `context.appendMemory()`。工具返回内容沿用当前 `buildToolResponseContent()`，不重新读取 Ledger 或 Artifact 构造另一份消息。工作记忆关闭时保持当前纯内存路径。写入失败向上抛出并由工作流记录失败，不继续执行依赖该消息的模型决策、工具调用或最终结果；已经提交的 Ledger/工具事实继续保留。
3. **区分执行请求与压缩后的写入段。** 首段可沿用当前 `requestId`；一次压缩使其 INVALID 后，下一条新消息以当前请求派生的有界唯一段标识创建新 BUILDING 轮次，仍关联原 `runId`。运行上下文只需保存当前段标识和下一条序号；不再使用“内存快照前缀长度 + 收口写入后缀”。消息序号从 0 递增，重复写入同一逻辑位置必须校验内容相同后返回已有结果，内容冲突则失败；数据库唯一约束是最后防线。同一请求的进程级重启不自动重放执行，避免重复工具副作用。
4. **加载 READY 与以前 Run 的 BUILDING。** 按 `turn_seq, seq_no` 读取可用轮次。先从每个 BUILDING 轮次取出可形成合法模型输入的最大完整前缀：ASSISTANT 的工具调用必须有与之对应的全部 TOOL 消息；尾部未配对的调用及其局部结果保留在库中但暂不注入。新 Run 可看到旧 Run 的已提交 USER、完整工具调用组与终答；不能把部分工具结果伪造成成功。旧 READY 数据维持原有读取规则。当前 `requestId` 已存在 BUILDING/READY 段时，整个重复执行应明确拒绝或通过已有请求去重入口终止，不能再追加一份 USER 或重做工具；该检查在实施时接入实际请求入口。
5. **压缩在事务内替换完整可用投影。** `replaceReadyProjection()` 将构成本次内存输入的 READY、以前 Run 的可加载 BUILDING 和当前活动 BUILDING 轮次一同标为 INVALID，再写压缩 READY 轮次。事务成功才更新 `AgentContext.memory` 和当前段位置；失败则保留原消息和活动段，压缩服务返回原输入。新消息只写入新的 BUILDING 段，不能写到失效段。若压缩之后本轮无新消息，压缩 READY 已是完整可加载状态。压缩审计与现有摘要、微压缩、降级策略不变。
6. **“先持久化再展示”的范围以消息消费者为准。** ReAct 的下一次模型输入、它自己发出的 step/tool/complete 事件，以及最终结果写出，必须在相应工作记忆消息提交之后。`ToolAskExecutor.recordToolAsk()` 在响应回到 ReAct 前就能发布 LLM_RESPONSE，工具执行器也能独立发布 Ledger/Rich Tool 事件；这些事实事件不受此顺序保证。前端仍消费 Ledger/Runtime Event，不读取工作记忆表。

## Risks / Trade-offs

- [进程在单条消息写库后、中内存追加前终止] -> 下次 Run 从数据库恢复；本次 Run 不继续使用未完成内存状态。
- [工具批次只写入部分 TOOL 结果] -> 读取时按完整调用组截断可见前缀；保留所有已提交行和 Ledger 事实供核查。
- [压缩与增量写入交错] -> 主 ReAct 的消息追加保持顺序；同一 MySQL 事务处理失效与新投影，成功后切换活动段。并发 Run 冲突仍以唯一约束/事务失败显式暴露，不静默覆盖。
- [记忆库不可用时任务失败] -> 这是本阶段为了持久化先于使用而接受的取舍；Ledger 已提交事实不回滚，错误进入现有失败终态。
- [已有 BUILDING 语义对旧查询可见] -> 当前代码只读取 READY；本变更明确扩充读取与压缩查询，旧 READY 数据无需回填。

## Migration Plan

1. 在现有三表和 Repository/Mapper 上扩充逐条写入、状态转换及 BUILDING 加载；优先不改 DDL。只有现有索引无法支撑查询或约束时才提供单独增量 SQL，并写中文表/字段说明。
2. 实现 ReAct 消息写入点与工作流成功确认，随后扩充压缩替换范围；保持现有 `memory.working.enabled` 开关。部署前先运行 MySQL 定向测试，再进行真实工具与模型的压缩续行验收。
3. 回滚应用前关闭工作记忆开关。保留已写增量记录；旧版本只读取 READY，因此会忽略 BUILDING 的未完成进度，不能把回滚后的旧版读数视为完整历史。

## Open Questions

- 无需用户预先决定的阻塞项。实施时核对前端实际展示的每一种过程事件来源；若后续要求 LLM_RESPONSE 和 Rich Tool 过程事件也严格等待工作记忆提交，应另立事件发布时序变更。
