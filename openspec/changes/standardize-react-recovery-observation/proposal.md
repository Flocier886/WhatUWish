# 标准化 ReAct 工具恢复语义与 Observation 输入

## 概述
当前项目已经具备较完整的 ReAct 主链路、Python 工具接入、Ledger 记录、Memory 提取以及 Skill 子空间执行能力。
但在“工具调用失败后，下一轮模型如何更稳地恢复”这件事上，系统仍然主要依赖模型自己理解原始报错文本，缺少统一、稳定、可复用的恢复语义。

本次变更聚焦第一阶段能力建设：
不直接重做上下文压缩，也不引入完整状态机，而是先把工具执行结果整理成更适合下一轮 `think` 消费的 Observation 输入，为后续的上下文治理、memory 提取和更复杂的 agent 链路打基础。

## 当前问题
### 1. 失败结果不利于恢复
工具失败后，主链路或 skill 子空间通常只能看到原始错误文本，模型虽然理论上能自行判断下一步，但稳定性不够，容易反复重试错误参数或做出低质量决策。

### 2. 不同工具来源返回风格不一致
当前至少存在以下工具结果来源：
- Java tool
- Python tool
- skill_execute_tool
- 后续可能接入的脚本型 skill / MCP tool

这些来源虽然最终都会进入 `ToolExecutionResult`，但给 LLM 的信息结构不统一，难以复用。

### 3. TOOL message 写入前缺少统一翻译层
当前 tool 结果最终会写入 `AgentContext.memory`，并以 `LlmMessage(role=TOOL)` 进入下一轮思考。
问题不在 memory 容器本身，而在进入 memory 之前没有一层统一的“恢复友好翻译”。

### 4. 后续上下文治理会被低质量 observation 拖累
未来做 run 内上下文压缩、memory 提取、回放与分析时，都会依赖当前工具 observation 的质量。如果第一层就噪声很大，后续所有能力都会被拖住。

## 目标
- 围绕 `ToolExecutionResult` 建立统一的恢复语义出口
- 让不同工具来源在成功、失败、部分成功场景下具备一致的决策可读性
- 在 `DefaultToolRunner` 层完成结果归一和 Observation 摘要生成
- 让主链路与 skill 子空间优先消费“恢复友好”的 TOOL observation
- 让 Ledger 能同步保存关键恢复语义，便于后续 replay、memory 与分析复用

## 非目标
- 本次不实现 run 内上下文压缩与多层摘要治理
- 本次不引入完整状态机式恢复引擎
- 本次不重构所有工具实现
- 本次不实现脚本型 skill runtime
- 本次不改造 Plan/Execute 等其他 agent 链路

## 变更范围
本次变更包括：
- 为 `ToolExecutionResult` 增加标准 observation 获取能力
- 在 `DefaultToolRunner` 中补齐恢复语义字段：
  - `resultKind`
  - `failureType`
  - `retryable`
  - `target`
  - `recoverHint`
  - `observationSummary`
- 调整 ReAct 主链路与 Skill 子空间的 TOOL message 写入逻辑，优先写入标准 observation
- 将恢复语义通过 ledger ext 持久化，供后续 memory / replay 使用
- 补充针对失败恢复摘要、skill 子空间注入与 ledger 落库的测试

本次不包括：
- run 级上下文压缩策略
- session 级 memory 注入优化
- 脚本型 skill 执行器
- 全量工具的深度特化恢复策略

## 为什么现在做
当前 ReAct 链路已经开始承载真实工具调用，后续还会接入更复杂的 tool 与 skill。
如果不先把 tool observation 的输入质量做稳，工具数量一多就很容易出现：
- 失败后重复走错路
- prompt 噪声快速上升
- token 消耗变高
- skill 子空间与主空间相互传递低质量信息
- 后续 memory / replay 的收益被稀释

先完成这层标准化，可以显著提升当前链路的工程稳定性，也为未来的上下文治理与高级 agent 链路提供干净基础。
