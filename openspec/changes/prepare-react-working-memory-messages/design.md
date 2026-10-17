## Context

当前 `ReactAgentWorkflowExecuteStrategy` 从 Ledger 取得会话历史文本，放入 `AgentContext.memoryPrompt`。
`ReActAgent` 的每次 `toolAsk` 都只发送一条动态 SYSTEM；`AgentContext.memory` 虽保存当前 Run 的
ASSISTANT tool calls 与 TOOL observation，却只被格式化成文本。新版 master 使用稳定 SYSTEM，
历史、当前 query 和工具交互作为消息续接。本项目的 `LlmMessage` 与 `DomainMessageConverter`
已经具备所需角色和 toolCallId 转换，无需改变 LLM 协议。

## Goals / Non-Goals

**Goals:**

- 主 ReAct 同一 Run 的 SYSTEM 保持不变，包含角色、可用工具及适用现有能力的工作、失败和交付规则。
- Ledger 历史文本、当前用户输入以及当前 Run 的 assistant/tool 消息分别进入模型请求。
- 为下一步工作记忆加载提供现成的 `AgentContext.memory` 消息入口。

**Non-Goals:**

- 本阶段不建工作记忆表、不压缩、不检索旧消息、不复盘 Skill。
- 不把 Ledger 历史文本伪造成逐条历史消息；第二步由真实工作记忆消息替换该过渡输入。
- 不改 SummaryAgent 的最终摘要流程、Ledger/SSE/Replay 协议或 fixed/flow/auto 链路。

## Decisions

1. 在 `ReActAgent.initialize` 初始化工具后渲染一次 SYSTEM，并在当前 Run 中复用。模板只允许
   `{{tool_list}}` 等稳定信息；旧配置含 task/query/step/memory 占位符时回退默认模板。
   首步与后续步不再使用两套模板。这样与 master 的稳定 SYSTEM 方式一致，且不用新增 Prompt 服务。
2. 当前 Ledger 历史仍由 `MemoryFacade` 生成有预算的文本，调用模型时作为单独的 USER 历史上下文消息，
   放在当前 USER 任务前面；它不进入 SYSTEM，也不写入 `AgentContext.memory`。
   第二步切换到真实工作记忆消息后清空这一过渡文本即可避免双重注入。
3. 主 ReAct 启动时将当前 query 追加到 `AgentContext.memory` 一次；若 task 与 query 不同，
   在同一条 USER 消息中保留两者，相同时不重复。每轮模型请求按
   `SYSTEM -> 可选 Ledger 历史 -> AgentContext.memory` 发送。think/act 现有的 ASSISTANT tool calls、
   TOOL observation 按原顺序追加，保留 `toolCallId` 与原生消息角色。
4. 保留现有 tool definitions 和工具自带 `llmObservation`。工具描述排序后写入 SYSTEM，避免
   工具集合顺序不同导致无意义的提示词变化；Skill 使用约束继续由既有模板渲染器附加。
5. 固定 SYSTEM 借鉴新版 master 的通用工作方式、独立工具并行、失败处理和交付规则，
   同时保留本项目原生 tool calling 与 Skill 使用约束。尚未具备的长期偏好、`session_search`
   和 Skill 自动沉淀规则不提前写入主 prompt。

## Risks / Trade-offs

- [旧 Ledger 历史是文本快照] 历史角色无法还原为原生消息；本阶段明确标为历史上下文，第二步用工作记忆消息替换。
- [长任务可能累积更多原生消息] 本阶段维持既有步数上限；第二步再按 master 的阈值实现压缩，不提前加临时裁剪器。
- [旧自定义模板依赖动态占位符] 配置会回退稳定默认模板；开发与测试配置同步更新，并以定向测试确认。
- [SummaryAgent 将当前 Run 消息用于摘要] 保持现状；第二步选择工作记忆增量时须明确最终摘要和 ReAct 答案的关系，避免双重保存。

## Migration Plan

无需数据库迁移。部署时更新 ReAct 配置为单条稳定 SYSTEM；回退代码和配置即可恢复旧行为。

## Open Questions

第一步无阻塞问题。第二步的压缩阈值、旧 Ledger hydrate 方式和最终摘要入库策略，在该阶段
对照新版 master 的代码及本项目实测结果确定。
