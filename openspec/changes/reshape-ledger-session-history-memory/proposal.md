## Why

当前会话记忆虽然已经能够从 Ledger 读取历史事实，但最终按运行摘要、事实、任务和 artifact 等类型平铺渲染。该形式割裂了 `run -> LLM 决策 -> 工具执行 -> artifact` 的因果顺序，模型难以判断历史动作的前因后果；同时默认 2200 字符预算过小，且早期 Redis 问答会与 Ledger 事实混入同一 prompt。

本次在已有执行关联查询能力的基础上，将会话记忆正式收敛为连续的执行历史，并在预算受限时保留可复用产物和失败经验索引，使其成为面向下一轮 Agent 决策的可靠上下文，而不是按表类型罗列的数据库摘要。

## What Changes

- 将 session memory 的主内容改为连续的层级历史：按 Run 展示状态与结论，Run 内按 ReAct Cycle 展示 LLM、工具、观察结果和 artifact 引用。
- 用字符预算替代模糊的 token 命名，默认提高至适合多轮任务的预算；优先完整保留最新 Run，并以 Run、Cycle、字段粒度降级，禁止对原始文本做无语义的字符串截断。
- 当较早 Run 因预算被淘汰时，仅补充不与保留历史重复的高价值索引：可复用 artifact 与有明确原因的失败经验；普通 LLM 文本和泛化任务话术不得进入索引。
- `memoryPrompt` 只由 Ledger 连续历史构成。早期 Redis 短期记忆仍可保留其原有存储能力，但本次不再加载或合并进模型 prompt。
- 复用已建立的执行结构读取与 LLM/tool/artifact 关联能力；只将 artifact 的标识、用途、摘要和读取引用提供给模型，不将 artifact 正文塞入 session memory。
- 保持 Ledger 为完整原始事实源。本次只改变面向 LLM 的历史提取与预算渲染，不截断或改写持久化的原始 payload。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `structured-session-memory`: 将结构化 session memory 从按类型平铺的摘要改为连续 Run/Cycle 历史，并规定字符预算、旧历史索引与 Redis 隔离行为。

## Impact

- 主要影响 `agent/runtime/memory` 下的历史提取、预算策略、prompt 渲染和 `MemoryFacade` 组合逻辑。
- 复用 `ExecutionLedgerReadService` 提供的 Run、LLM、工具和 artifact 层级关联，不调整其原始事实持久化语义。
- Agent 入口仍仅消费 `memoryPrompt`；不引入 tokenizer、向量检索、用户偏好记忆、Redis 融合、前端回放或 artifact 正文读取能力。
