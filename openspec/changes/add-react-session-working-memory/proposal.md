## Why

当前主 ReAct 的跨 Run 上下文仍由 Ledger 历史文本临时拼接，无法保存可续接的原生消息链，也无法在长任务运行中压缩。新版 master 已将工作记忆建成独立的 turn/message 投影，并在模型调用前按上下文预算压缩；本阶段把这套核心流程适配到本项目的本地单用户 ReAct。

## What Changes

- 新增会话工作记忆 turn、message 和压缩记录的独立持久化，保留消息角色、tool call 与 toolCallId；普通成功轮次只追加本轮 ReAct 增量，压缩时以新 READY 投影替换旧 READY 投影，旧行仍可供下一阶段检索。
- ReAct 启动时优先加载同会话 READY 消息；尚无投影时，将现有有预算的 Ledger 历史作为一次性过渡上下文，并随首个成功轮次建立新投影，避免重复注入。
- 每次主 ReAct 模型决策前估算 SYSTEM、工具定义及消息的上下文水位；触发时先清理旧工具结果，必要时借鉴 master 的摘要压缩、近期消息保留及本地降级，并及时同步数据库投影和本轮消息列表。
- 工作记忆仅保存主 ReAct 的消息轨迹；后置 SummaryAgent 及现有 Artifact 交付、Live SSE、Replay 合同维持现状，不将其第二份终答写入工作记忆。
- 提供明确的数据库部署脚本、配置、定向测试与真实跨 Run 验收步骤。

## Capabilities

### New Capabilities

- `react-session-working-memory`: 主 ReAct 的跨 Run 工作记忆投影、运行中压缩、持久化及冷启动过渡。

### Modified Capabilities

无。本变更将阶段一的原生消息入口接入新的工作记忆源；其稳定 SYSTEM 与消息角色要求继续有效。

## Impact

- 领域层：`ReactAgentWorkflowExecuteStrategy`、`ReActAgent`、`AgentContext`、记忆服务与压缩算法。
- 基础设施：MyBatis DAO/mapper、MySQL 工作记忆表及与现有 `ledger.persistence` 一致的内存测试实现。
- 模型调用：沿用现有 LLM 入口，压缩摘要作为内部调用，不改变对前端公开的 API/SSE/Replay。
- 范围外：稳定偏好事实记忆、`session_search` 工具、Skill 复盘、子 Agent/Plan-Execute、SummaryAgent 移除与主流程收口。
