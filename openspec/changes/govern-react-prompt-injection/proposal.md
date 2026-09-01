# 治理 ReAct Prompt 注入层

## 概述
当前项目已经完成了 ReAct 主链路、Ledger 账本、Session 级记忆注入、Python 工具运行时以及 Skill 基础能力的第一阶段建设。上一阶段已经围绕工具执行结果建立了较统一的恢复语义与 observation 摘要能力，能够让主链路在工具失败、空结果、部分成功等场景下拿到更适合继续推理的输入。

接下来需要进入第二阶段优化：治理 ReAct 的 prompt 注入层。当前问题不再是“工具执行完有没有结果”，而是“哪些信息应进入 prompt、以什么层次进入、是否发生重复注入，以及这些信息是否会逐轮污染后续推理质量”。

本次变更聚焦 Prompt 注入层治理，只处理当前 ReAct 主链路中与 `task`、`memoryPrompt`、运行期 `memory`、`lastThought`、`lastObservation` 等相关的上下文组织方式，目标是在不重构整套 tool 协议的前提下，提升当前阶段的推理稳定性、信息清晰度与后续可扩展性。

## 当前问题
### 1. 同一语义存在多通道重复注入
当前 ReAct 后续轮次 prompt 中会同时看到：
- `task`
- `query`
- `lastThought`
- `lastObservation`
- `memory`
- `memoryPrompt`

而运行期 `memory` 本身已经包含了用户消息、上一轮 assistant 思考结果以及 TOOL observation。这样会出现多种重复：
- `task` 与首条 USER message 重复
- `query` 与 `task` 在不少测试场景中重复
- `lastThought` 与 `memory` 中上一轮 ASSISTANT 内容重复
- `lastObservation` 与 `memory` 中上一轮 TOOL 内容重复
- `memoryPrompt` 与近期 `memory` 可能存在语义重叠

### 2. 上下文职责边界还不够明确
虽然项目已经把 `task` 与 `memoryPrompt` 分开，但当前主链路中各类上下文的职责仍然偏混合：
- 哪些内容属于会话级历史记忆
- 哪些内容属于单次 run 的工作记忆
- 哪些内容只应作为上一轮压缩结果
- 哪些内容应放在高优先级提示区而不是消息链

如果职责不清，随着更多工具、artifact、skill 和记忆能力接入，prompt 会越来越重且越来越难控。

### 3. 当前 observation 虽已标准化，但注入方式还未治理
上一阶段已经把工具执行结果收口为更适合主链路消费的 observation 文本，但这些 observation 当前仍会通过多种渠道同时进入 prompt。问题已经从“结果质量低”转变为“高质量结果如何被干净地注入”。

### 4. 后续 richer tool、复杂 skill 与 memory 扩展会快速放大问题
未来如果继续接入：
- richer tool 的更强结构化结果
- 更复杂的 skill 子空间输出
- 更多 artifact 摘要
- 更长的 session 记忆

那么当前重复注入、职责混合的问题会被迅速放大，直接影响模型的工具选型质量、稳定性与 token 成本。

## 目标
- 明确 ReAct 主链路中各类上下文的职责边界
- 治理 prompt 中的重复注入，降低噪声与 prompt 污染
- 保留上一阶段 observation 标准化成果，并让其以更合理的方式进入后续推理
- 控制上下文注入规模，使当前链路在工具数量增加后仍保持可理解性
- 为后续 richer tool observation 契约演进预留清晰边界，但本次不展开大改

## 非目标
- 本次不重构现有所有工具的返回协议
- 本次不全面切换到隔壁项目那种 richer tool 自定义 `llmObservation` 体系
- 本次不改造 Plan / Execute / Workflow 等其他 agent 主链路
- 本次不做新的记忆提取来源扩展，只治理当前已存在的注入入口
- 本次不引入完整的 prompt 状态机或复杂上下文压缩算法

## 变更范围
本次变更包括：
- 梳理并重定义 ReAct prompt 中各类上下文变量的职责
- 调整 ReAct 首轮与后续轮次 prompt 模板的注入结构
- 重新审视 `memoryPrompt`、`memory`、`lastThought`、`lastObservation` 的组合方式
- 为上下文注入建立去重、裁剪与分层规则
- 补充验证当前注入逻辑的测试，避免后续代码改动重新引入 prompt 污染

本次变更不包括：
- richer tool 协议全面升级
- 新工具返回 typed observation builder
- Ledger schema 调整
- Skill runtime 协议改造

## 为什么现在做
当前项目刚完成第一阶段的工具 observation 标准化，正是进入第二阶段上下文治理的最佳时点。此时：
- Observation 质量已有基础
- ReAct 主链路仍相对可控
- richer tool 改造尚未开始，治理成本最低
- 后续若继续堆叠工具与记忆能力，不先清理注入层会让问题越来越难收口

先把 prompt 注入层做好，可以显著提升当前 ReAct 的决策质量，也能为后续 richer tool、复杂 skill 和更强记忆体系提供干净的承接层。
