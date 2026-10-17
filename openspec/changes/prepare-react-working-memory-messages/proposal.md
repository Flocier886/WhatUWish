## Why

当前主 ReAct 每一步都把任务、Ledger 历史和工具观察拼成新的单条 SYSTEM，运行内虽有结构化消息却没有交给模型续接。新版 master 的工作记忆与压缩以稳定 SYSTEM 和独立消息序列为基础，因此先整理主流程入口，避免下一阶段在旧提示词结构上叠加新存储。

## What Changes

- 主 ReAct 使用同一条稳定 SYSTEM 指令；当前任务、Ledger 历史文本和运行内对话分别进入消息序列。
- 后续模型调用续接 assistant tool calls 与对应 TOOL observation，避免把这些内容转成动态 SYSTEM 文本或重复拼接。
- 清理首步/后续步两套 ReAct 提示词配置，保留工具选择和 Skill 使用约束。
- 记录四步记忆升级路线，本变更只实施第一步；不新增记忆表、压缩、旧消息查询或复盘。

## Capabilities

### New Capabilities

- `react-memory-message-context`: 主 ReAct 稳定 SYSTEM、历史上下文与结构化消息续接。

### Modified Capabilities

无。

## Impact

涉及 `ReActAgent`、`ReactorConfig`、开发/测试配置及定向测试；`MemoryFacade` 的 Ledger 读取、LLM 消息转换、Ledger 事实记录和前端 SSE/Replay 协议沿用现状。整体路线记录在 `docs/memory-upgrade-roadmap.md`。
