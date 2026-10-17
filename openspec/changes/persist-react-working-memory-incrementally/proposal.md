## Why

当前工作记忆在正常轮次结束后统一追加；若进程在工具执行或下一次模型决策期间中断，已产生但尚未压缩的 USER、ASSISTANT、TOOL 消息不会进入工作记忆表。希望沿用现有 Ledger 事实优先的思路，让主 ReAct 的每条新消息先持久化，再进入可续接的模型上下文，并保留失败轮次的已提交进度。

## What Changes

- 主 ReAct 初始化时持久化 Ledger 冷启动过渡消息和当前 USER；模型产生 ASSISTANT、工具产生最终 TOOL observation 后逐条持久化，成功后再加入本轮 `AgentContext.memory`。
- 使用现有 turn/message 表区分构建中、成功可用和压缩失效的记录；同一 Run 重试写入保持幂等，跨 Run 可恢复已提交的未完成进度，不能把失败或步数耗尽伪装成成功轮次。
- 运行中压缩仍在模型决策前触发，继续使用既有微压缩、摘要和裁剪算法；压缩事务同时处理当前构建中的消息，压缩后新消息写入新的增量段，避免写回失效轮次或重复写入完整投影。
- 工作记忆写入失败时停止依赖该消息的后续 ReAct 操作并保留已提交的 Ledger 事实；正常收口改为确认当前增量段状态，不再重复批量插入本轮消息。SummaryAgent 的独立消息仍不进入主 ReAct 工作记忆。
- 补齐 MySQL、内存存储和真实流程验证，重点覆盖工具调用配对、压缩续行、异常恢复及现有 Artifact/Live/Replay 合同。

## Capabilities

### New Capabilities

- `react-incremental-working-memory`: 主 ReAct 逐条持久化、未完成进度恢复、压缩后续写及失败边界。

### Modified Capabilities

无已发布的主规格；本变更接续 `add-react-session-working-memory` 阶段，并覆盖其中“成功收口才写普通轮次增量”的旧时序。

## Impact

- 主要涉及 `ReActAgent`、`ReactAgentWorkflowExecuteStrategy`、工作记忆 Repository/DAO/Mapper、压缩服务与对应测试。沿用现有三表；若现有索引或状态查询不足，以独立增量 SQL 做最小调整。
- Ledger、Artifact、前端 API/SSE/Replay 的协议不随工作记忆表变化。Ledger 驱动的 LLM/工具运行事件及 Rich Tool 过程事件有独立发布时机；本阶段保证记忆写入先于 ReAct 将该消息用于后续决策或产出最终结果，不把它误述为所有前端过程事件都在工作记忆提交之后。
