## Context

本变更只处理路线图第二步。完整新版 master 的对照位置是 `D:/JavaStudy/ai-agent-master-02/ai-agent-master`：`ReactAgentExecuteStrategy.enrichWorkingMemory()` 优先读取 READY 消息、无投影时回退 Ledger；`BaseAgent.run()` 预装历史并追加当前 query，`BaseAgent.compactWorkingMemoryIfNeeded()` 在每次模型调用前压缩并同步上下文，`ReactTurnCloseSupport` 在成功收口后追加本轮增量；持久化和压缩分别由 `SessionWorkingMemoryServiceImpl`、`SessionContextCompactionServiceImpl` 承担。master 的 `WorkingMemoryCompactor` 与 `CompactionPrompt` 提供工具配对安全的窗口切分、摘要和降级思路。

本项目已有稳定 SYSTEM、`AgentContext.memory` 中的原生 `LlmMessage`、MyBatis/MySQL Ledger 存储和 Ledger 历史文本回退；没有独立工作记忆表、上下文窗口配置或模型输入 token 跟踪器。`SummaryAgent` 仍负责后置摘要与 Artifact 选择，`run_id` 是字符串。master 的用户偏好 LTM、子 Agent scope、Plan-Execute、暂停恢复与 provider 专属 token 快照均非本阶段前提。

## Goals / Non-Goals

**Goals:**

- 让主 ReAct 的消息链可跨 Run、跨进程恢复，普通成功轮次增量写入，压缩时即时写新投影。
- 保留 master 的关键顺序：预装 READY 消息、每步模型调用前微压缩、超阈值摘要压缩、失败降级、成功轮次收口写入。
- 将旧 Ledger 会话平滑带入新投影，同时守住 Ledger/Memory/Artifact/Observation 的职责边界。

**Non-Goals:**

- 不实现用户级稳定偏好、`session_search`、RAG 检索、Skill 自动复盘及子 Agent/Plan-Execute 工作记忆。
- 不删除 SummaryAgent，不重做主流程结果与 Artifact 选择，不修改前端 API/SSE/Replay。
- 不照搬 master 的 LTM flush、session-memory provider hook、prompt-cache token 快照和交互暂停恢复；这些依赖本项目尚未具备。

## Decisions

1. **数据模型以 master 的三张表为逐字段基线。** 新增 `ai_agent_working_memory_turn`、`ai_agent_working_memory_message`、`ai_agent_working_memory_compaction`，保留 master 的 `BUILDING/READY/INVALID`、`origin_message_key`、`message_kind`、`visibility`、token 估算、检索索引及压缩事件的受限 `before_messages_json/after_messages_json`。仅将 `run_id` 调整为本项目的字符串 ID，将本项目 `LlmMessage` 不具备的 reasoning/base64 字段保留为空兼容列；当前只写 `memory_scope=main`，不引入 userId。采用领域 Port + MySQL MyBatis adapter，与现有 `ledger.persistence=memory` 模式对应提供内存测试 adapter。下一阶段 `session_search` 可直接查询失效旧消息，无须再迁移表结构。
2. **加载与冷启动。** `ReactAgentWorkflowExecuteStrategy` 在当前 Run 启动后、ReAct 初始化前加载 READY 投影，排除当前 `requestId`。存在投影时禁用现有 `MemoryFacade` Ledger 历史注入。无投影时调用现有 `MemoryFacade.buildMemoryPrompt()`，将有预算的历史文本作为一条注明“旧会话历史”的 USER 消息放入预装前缀；这不是伪造逐条原生历史。第一次正常完成时将该过渡消息与本轮轨迹一同写入工作记忆，后续只读新投影。旧 Ledger 依旧是事实来源。
3. **主 ReAct 消息生命周期。** `ReActAgent.initialize()` 预装工作记忆前缀后只追加一次当前 USER。每步继续追加模型的 ASSISTANT/tool calls 和 TOOL observation。进入 SummaryAgent 前冻结 ReAct 工作记忆快照；工作流成功、ReAct 确有无工具调用的正常终答时，按前缀长度导出并保存新增后缀。`SummaryAgent` 追加的另一条 ASSISTANT 不参与该快照；步数耗尽、异常和空终答不写成功 turn。若本轮曾压缩，压缩结果整体成为新前缀，此后只写新增后缀。此做法尽量对齐 master 的 `exportWorkingMemoryDelta()`，且不修改现有交付流程。
4. **压缩触发和算法。** 在每次 `ReActAgent.think()` 调用主模型前检查。使用可配置的输入上下文窗口（默认按 master 的 100k 估算，配置项显式说明需按实际模型调整）；估算范围含稳定 SYSTEM、工具定义及当前消息。借鉴 master `CompactionBudget` 的阈值与 `WorkingMemoryCompactor`：先对旧 TOOL 正文做 microcompact，最近 N 条保留；仍超阈值时按 head/middle/tail 切分，保留最新 USER、近期 ASSISTANT 与完整的工具调用/结果组，用摘要模型压缩 middle，并用明确的历史摘要围栏重注入。已有摘要采用迭代更新。摘要使用现有 `LLM.call` 内部入口及可配置超时；可恢复错误用本地摘要和安全裁剪兜底，认证/配额等明确不可恢复错误保持原消息并记失败记录。摘要 prompt 借鉴 master 的事实、约束、进度、未完成任务分节，但只保留本项目有意义的字段，禁止编造事实和保留密钥。
5. **压缩同步与失败语义。** 有效压缩调用 `replaceReadyProjection`：在一个本地数据库事务内将旧 READY turn 标记 INVALID、插入压缩 turn 及其消息；只在确有结构或 token 收益时写入。写入成功后替换本轮 `AgentContext.memory` 并将完整压缩列表设为增量基准。压缩审计按 master 保留触发请求、策略、前后估算、摘要及有上限的前后消息快照。写入失败记录日志和失败审计，本轮保留原消息，避免正常收口只追加终答而丢失当前任务；下轮按数据库中最后一个完整 READY 投影恢复。普通轮次写入也采用幂等的 turn/message 本地事务，记忆故障不覆盖既有 Ledger 终态。这里增加单数据库事务是为了避免旧 READY 已失效而新投影未写完，其他写入时机仍依照 master 的收口追加和运行中即时压缩。
6. **运行与部署。** 工作记忆只改变模型上下文和新增存储，不新增前端状态。提供独立增量 SQL（本项目没有自动迁移框架），部署先执行 DDL 再启用功能；回滚代码/开关后既有 Ledger 仍可读取。配置项集中在 `memory.working`，至少涵盖启用、上下文窗口、阈值、微压缩条数/长度和摘要超时。

## Risks / Trade-offs

- [压缩后的 ReAct 原始消息与投影不同] Ledger 继续保留实际调用和工具事实，Memory 只保存模型下一步可见投影；测试分别核对两者。
- [压缩发生在失败轮次中] 已产生的压缩投影可能含本轮部分 USER/工具消息，但不会写成“成功轮次”；下轮可以恢复这些上下文。此点沿用 master 的运行中同步语义。
- [摘要模型或记忆数据库不可用] 模型摘要使用有界超时和本地降级；记忆存储失败记录且主 ReAct 继续，下一轮回退到最近已提交投影或 Ledger。
- [本项目缺少 provider 输入 token 元数据] 首版使用明确配置的窗口及本地估算，真实模型验收时按所选模型调整阈值；不能把输出 `maxTokens` 当作输入窗口。
- [同 session 同时启动多个 Run] 本地单用户不等于天然串行；`requestId`/序号唯一约束可阻止重复行，但并发写顺序需要在实施时做定向验证，必要时在该存储适配器内做会话级串行化。
- [SummaryAgent 结果可能与 ReAct 终答措辞不同] 本阶段只记录主 ReAct 实际看到的终答，不把摘要再次注入；主流程唯一终答与交付统一仍按路线图后续单独设计。

## Migration Plan

1. 先审核并执行本阶段独立 MySQL DDL，再部署应用。现有历史表不回填；旧会话首次进入新链路时使用有预算的 Ledger 过渡消息。
2. 使用内存 adapter 做消息/压缩单元测试，MySQL 做重启重载、失效旧消息、幂等及事务回归；真实模型验证连续多步和压缩后继续执行，核对现有 Artifact/Live/Replay。
3. 回退时关闭 `memory.working.enabled` 或回滚应用；新增表可保留，Ledger 历史仍可供旧入口使用。再次开启时按 READY 投影恢复。

## Open Questions

- 无需用户预先决定的阻塞项。具体 `context-window-tokens` 以验收所用模型的输入上限校准，默认值只是 master 风格的本地估算。
