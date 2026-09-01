# 工具自带 Observation 协议与 Ledger 事实同源化设计

## 1. 设计目标
本次设计不只是“把 Observation 文本做得更漂亮”，而是要改变工具结果在系统中的职责分配方式：

- Observation 的生产责任从统一层迁移到工具自身
- `DefaultToolRunner` 从“结果解释层”降级为“执行编排层”
- Ledger 不再只记录统一归一结果，而是记录工具自带的事实结果
- 后续 Memory / Replay / Skill / 更复杂 Agent 都可以复用同一套工具事实协议

## 2. 当前架构的问题定位
当前链路大致可抽象为：

```text
tool.execute(...)
  -> raw payload
  -> DefaultToolRunner normalize
  -> recovery policy 统一补 observationSummary
  -> ToolExecutionResult.preferredObservationText
  -> ReAct / Skill memory
```

这种设计的问题不在于“不可用”，而在于：

- 工具本身缺少成功/失败结果表达权
- 全局 Runner 越来越懂工具语义
- 统一恢复策略容易成为不断堆特殊规则的中心
- Ledger 记录的是“统一层解释后的结果”，不是“工具原生结果协议”

## 3. 目标架构
本次希望演进到如下结构：

```text
BaseTool.execute(...)
  -> ToolResultPayload
       - toolResult
       - llmObservation
       - structuredOutput
       - ledgerFacts
       - artifactRefs
       - failed / errorCode / errorMessage

DefaultToolRunner
  -> 只负责执行、计时、异常兜底、归一为 ToolExecutionResult、写 Ledger

ReAct / Skill
  -> 优先消费 llmObservation

Ledger
  -> 记录 llmObservation + structuredOutput + ledgerFacts + artifactRefs

Memory / Replay（后续）
  -> 优先从 Ledger 中读取 structured facts
```

## 4. 设计原则
### 4.1 结果语义由工具负责
每个工具必须自己定义：

- 成功时主智能体看到什么
- 失败时主智能体看到什么
- 哪些结构化结果适合落 Ledger
- 哪些产物引用需要保留

统一层不再替工具“脑补”高质量 Observation。

### 4.2 统一层保留运行时职责，不承载业务语义
`DefaultToolRunner` 应只保留：

- 工具查找
- 调用执行
- 耗时统计
- 运行时异常捕获
- 最终归一到 `ToolExecutionResult`
- Ledger 分发

它不应继续承担“具体工具成功/失败语义生产器”的角色。

### 4.3 成功和失败都必须有明确 Observation
不能只优化成功场景，也不能只优化失败恢复。
每个工具返回协议都必须覆盖：

- success
- failure
- partial_success（如需要）

并且这些状态都应带上主智能体可直接消费的 Observation。

### 4.4 Ledger 与 Observation 同源，但职责不同
工具返回的结果协议中应同时包含：

- `llmObservation`
  用于下一轮推理
- `ledgerFacts`
  用于持久化事实、Memory 提取、Replay

两者来源应同一套工具语义，但消费方式不同，避免互相污染。

## 5. 核心对象设计
## 5.1 新增 `ToolResultPayload`
参考隔壁 master 的设计思想，新增统一结果载体 `ToolResultPayload`，由工具实现直接返回。

建议字段：

- `toolResult`
  原始或展示用文本结果
- `llmObservation`
  给主智能体继续推理的 Observation
- `structuredOutput`
  给系统逻辑 / Ledger / Replay 使用的结构化输出
- `ledgerFacts`
  适合直接落库或转 Ledger 的领域事实
- `artifactRefs`
  产物引用
- `failed`
  是否失败
- `errorCode`
  失败码
- `errorMessage`
  失败信息
- `metadata`
  附加信息

建议提供静态工厂：

- `success(...)`
- `structured(...)`
- `failure(...)`
- `partialSuccess(...)`

这样工具成功/失败都能显式返回统一协议，而不是把失败交给统一恢复策略兜底表达。

## 5.2 调整 `ToolExecutionResult`
`ToolExecutionResult` 继续保留为“运行时执行记录对象”，但职责需要变化。

它不再负责“推导 Observation”，而是保存 Runner 归一后的执行结果：

- 基础执行信息：
  - `toolName`
  - `toolCallId`
  - `sourceType`
  - `status`
  - `startedAt`
  - `finishedAt`
  - `durationMs`
- 工具结果协议投影：
  - `toolResult`
  - `llmObservation`
  - `structuredOutput`
  - `ledgerFacts`
  - `artifactRefs`
  - `errorCode`
  - `errorMessage`

兼容期可保留 `getPreferredObservationText()`，但其实现应优先读取 `llmObservation`，而不是再通过统一策略推导。

## 5.3 调整 `PythonToolResultPayload`
当前 Python 工具已经存在 `PythonToolResultPayload`，本次建议让它向统一协议靠拢：

- `outputText` 或 `toolResult`
- `llmObservation`
- `structuredOutput`
- `ledgerFacts`
- `artifactRefs`
- `failed / errorCode / errorMessage`

这样 Java 侧 `PythonToolAdapter` 在映射结果时不需要再统一“猜测 Observation”。

## 5.4 Skill 结果协议统一
`SkillExecutionResult` 当前已经有：

- `finalAnswer`
- `skillResultSummary`
- `structuredOutput`
- `artifactRefs`

本次建议让 Skill 也显式提供：

- `llmObservation`
- `ledgerFacts`

这样 Skill 在主空间中就与普通工具共享同一消费协议。

## 6. `DefaultToolRunner` 的职责收缩
## 6.1 保留职责
- 工具存在性校验
- 调用执行
- 执行异常兜底
- 运行时信息统计
- 将工具返回结果归一成 `ToolExecutionResult`
- 调用 Ledger 记录服务

## 6.2 删除或降级职责
以下能力应从“默认主路径”中退场：

- 统一生成普通工具的成功 Observation
- 统一生成普通工具的失败 Observation
- 基于工具名的统一恢复语义翻译
- 基于全局策略的 Observation Summary 生产

## 6.3 仅保留基础异常兜底
仍然需要保留少量全局兜底场景：

- tool not found
- 执行时抛出未捕获异常
- 外部适配器协议不合法

这些场景不是“具体工具失败语义”，而是“运行时基础设施失败语义”，因此适合继续由 Runner 生成 emergency failure payload。

## 7. 工具实现方式
## 7.1 Java 工具
Java 工具直接返回 `ToolResultPayload`。

成功示例：

```text
toolResult = 原始结果或展示文本
llmObservation = 给主智能体看的精简结果
structuredOutput = 结构化结果
ledgerFacts = 账本事实
```

失败示例：

```text
failed = true
errorCode = ...
errorMessage = ...
llmObservation = 该工具定义的失败 observation
structuredOutput = 最小失败结构
ledgerFacts = 最小失败事实
```

## 7.2 Python 工具
Python 工具服务层也应改为返回统一语义结构，而不是只返回：

- output
- structured
- error

建议每个 Python 工具函数在成功/失败路径都显式构造结果协议，再由 FastAPI 响应层直接返回。

这样做的意义是：

- Observation 责任留在工具侧
- Java 适配层只做协议映射
- 不再把“Python 工具失败怎么解释”留给 Java 全局层

## 7.3 Skill 工具
`skill_execute_tool` 与后续 skill 内部工具，应遵循同样规则：

- Skill 子空间完成后，返回自己的 Observation
- Skill 失败时也返回可继续决策的 Observation
- Skill 中产生的结构化结果与产物引用同样进入 Ledger

## 8. Ledger 设计调整
## 8.1 Tool Invocation Ledger 增强
`tool_invocation_ledger` 记录应至少覆盖：

- toolName
- sourceType
- status
- errorCode
- errorMessage
- llmObservation
- structuredOutput 摘要或原文
- ledgerFacts
- artifactRefs
- input / request summary
- duration / startedAt / finishedAt

## 8.2 事实字段的落库策略
优先方案：

- `llmObservation`
  独立字段或 ext 中稳定字段
- `structuredOutput`
  JSON 落库
- `ledgerFacts`
  JSON 落库
- `artifactRefs`
  JSON 数组或 ext 中稳定字段

这样后续 Memory 提取器就可以优先从结构化事实读取，而不是再从 Observation 文本反推。

## 9. ReAct / Skill 消费策略
## 9.1 ReAct
ReAct 的 TOOL memory 与 `lastObservation` 应优先消费：

- `ToolExecutionResult.llmObservation`

不再依赖统一 recovery policy 补写的 `observationSummary`。

## 9.2 Skill
Skill 子空间中 tool 返回结果也应优先消费 `llmObservation`，确保：

- 主空间
- 子空间

两边的 Observation 消费规则保持一致。

## 10. 兼容策略
考虑当前项目中已经存在部分旧工具和旧测试，本次建议采用“兼容过渡”：

- 工具若返回 `ToolResultPayload`，走新协议
- 工具若返回旧 payload，Runner 仅做最低限度兼容映射
- 兼容逻辑只作为过渡层保留，不再继续堆叠新规则

待核心工具迁移完成后，再逐步删除旧兼容路径。

## 11. 测试策略
### 11.1 单元测试
- 新结果协议对象测试
- `DefaultToolRunner` 对新协议映射测试
- Python 适配层映射测试
- Skill 结果映射测试
- Ledger 记录字段测试

### 11.2 Live 测试
- ReAct Python 工具链路
- 失败恢复链路
- Skill 执行链路

重点验证：

- 成功时 Observation 是否来自工具自身
- 失败时 Observation 是否来自工具自身
- Prompt 中是否消费到新的 `llmObservation`
- Ledger 中是否写入了同源 Observation 与结构化事实

## 12. 可删除/收敛的旧职责
本次明确允许清理以下冗余逻辑，只要新协议已经覆盖：

- 统一恢复语义注册表中对普通工具成功/失败 Observation 的主路径处理
- `ToolExecutionResult` 中过度依赖 `observationSummary` 的旧逻辑
- `DefaultToolRunner` 中针对普通工具不断扩张的统一解释职责

保留原则：

- 对运行时基础异常的全局兜底保留
- 对未迁移旧工具的兼容映射保留临时过渡

## 13. 设计结论
这次改动的本质不是“优化一句 Observation 文本”，而是：

**把工具结果表达权还给工具自己，把全局运行时从语义层退回到编排层。**

这样做之后，项目会得到一条更健康的主链路：

- 工具自己定义成功/失败 Observation
- ReAct / Skill 消费稳定的 `llmObservation`
- Ledger 记录结构化事实而非模糊字符串
- Memory / Replay 后续建立在更硬核的工具事实之上

这会让你的项目更接近你一直强调的那种高质量、分层清晰、长期可扩展的 Agent 工程架构。
