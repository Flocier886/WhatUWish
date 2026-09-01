# ReAct Prompt 注入层治理设计

## 1. 设计目标
本次设计的核心不是“增加更多上下文”，而是“让真正有用的上下文以清晰、低噪声、低重复的方式进入 ReAct 推理”。

需要同时满足：
- 不破坏现有 ReAct 主链路、Ledger、Memory 与 Skill 的基础能力
- 继续复用上一阶段已经建立的 observation 标准化成果
- 减少 prompt 中的重复表达与语义回声
- 为未来 richer tool 体系演进留下清晰扩展点

## 2. 设计原则
### 2.1 先治理注入层，再升级 tool 协议
当前最急迫的问题是 prompt 污染与上下文混杂，而不是所有工具都缺 richer observation。先收紧注入层，可在不扩大改动范围的情况下立即提升链路质量。

### 2.2 上下文按职责分层，而不是按来源堆叠
是否注入 prompt，不取决于“这个字段现在有没有”，而取决于“它在本轮推理中扮演什么角色”。

### 2.3 同一语义尽量只保留一个主入口
如果某段信息已经通过高质量摘要进入 prompt，就不应再通过原始消息链重复强调。重复越多，模型越难判断优先级。

### 2.4 兼容现有能力，但对未来演进留接口
本次不引入全面 richer tool 改造，但要避免把后续 richer observation 的演进路线堵死。

## 3. 当前上下文结构问题分析
当前 ReAct prompt 的主要输入源如下：

```text
task
query
memoryPrompt
memory
lastThought
lastObservation
tool_list
```

其中重复关系主要包括：

```text
task
  -> 常与 query 语义重叠
  -> 常与 memory 中首条 USER message 重叠

lastThought
  -> 常与 memory 中最新 ASSISTANT 消息重叠

lastObservation
  -> 常与 memory 中最新 TOOL 消息重叠

memoryPrompt
  -> 常与近期 memory 中已出现的事实存在摘要级重叠
```

如果继续让这些内容并列进入 prompt，随着步骤增长会产生以下问题：
- 用户任务描述被多次重复
- 模型不断重新看到上一轮同一结果的多种表述
- 历史记忆与运行态记忆边界模糊
- token 消耗与决策噪声同步上升

## 4. 目标上下文分层
本次将 ReAct 注入层按以下三层治理：

### 4.1 任务层
职责：表达当前 run 需要完成的目标，不携带历史注入内容。

建议保留：
- `task`
- 必要时保留 `query`，但避免与 `task` 双重强调

约束：
- `task` 只代表当前任务原文
- 不再把记忆内容重新拼回 `task`

### 4.2 会话记忆层
职责：提供跨 run、跨轮次的会话级历史背景。

建议入口：
- `memoryPrompt`

约束：
- `memoryPrompt` 应保持摘要化、低噪声
- 属于“背景记忆”，不是“当前轮执行细节”
- 若 prompt 模板支持占位符，则只通过一个明确位置进入

### 4.3 运行态工作记忆层
职责：承载本次 run 内的连续推理轨迹。

主要来源：
- `memory`
- `lastObservation`
- `lastThought`

治理原则：
- `memory` 负责保留主链路真实消息链
- `lastObservation` / `lastThought` 是压缩视图，不应与 `memory` 形成大面积重复

## 5. 治理方案
## 5.1 首轮 prompt
首轮更关注任务启动，不应过度注入运行态重复信息。

首轮建议保留：
- `task`
- `tool_list`
- `memoryPrompt`
- 精简后的 `memory` 或仅保留首轮必要消息

首轮不需要：
- `lastThought`
- `lastObservation`

原因：
- 首轮本来没有上一轮动作
- 让 prompt 更聚焦于“理解任务并决定首个工具动作”

## 5.2 后续轮次 prompt
后续轮次重点不再是重复解释任务，而是：
- 理解上一轮发生了什么
- 判断任务是否已完成
- 决定下一步动作

因此后续轮治理重点是：
- 控制 `memory` 的展开量
- 避免 `lastThought` 与 `memory` 重复
- 避免 `lastObservation` 与 `memory` 中最新 TOOL 内容重复

设计建议：
- 保留 `lastObservation` 作为“上一轮核心观察”
- `memory` 仍保留，但应避免再把同一 observation 全量重复
- `lastThought` 视测试效果决定是否保留；若其与 memory 中 ASSISTANT 消息重叠严重，可下调权重或移除

## 5.3 `memory` 的展示策略
当前 `memoryAsText(context)` 会把全部消息直接摊平成文本，这对小链路可用，但对后续复杂链路容易失控。

本次不做复杂压缩算法，但可先引入基础治理：
- 明确 `memory` 主要承载链路连续性，而不是完整历史复述
- 对 TOOL / ASSISTANT 消息做基础裁剪或保序精简
- 避免同一轮 observation 在 `memory` 中原样出现后，又被 `lastObservation` 原样重复

## 5.4 `lastObservation` 的角色收敛
上一阶段已经让 `preferredObservationText` 成为高质量 observation 主入口。

本次将进一步明确：
- `lastObservation` 是“上一轮最关键的外部反馈摘要”
- 它用于帮助下一轮快速聚焦
- 它不应再与 `memory` 中 TOOL 消息形成强重复

如果后续验证发现 `memory` 中最新 TOOL 消息已足够清晰，则可进一步弱化 `lastObservation`；但在本次阶段先保留它，优先解决重复注入问题。

## 5.5 `memoryPrompt` 的入口统一
当前代码已支持：
- 模板显式包含 `{{memory_prompt}}`
- 模板不包含时，自动在末尾追加“账本记忆注入”

本次建议统一到更明确的策略：
- ReAct prompt 模板中显式预留 `{{memory_prompt}}`
- 避免运行时再做隐式尾部拼接兜底

原因：
- 模板结构更可读
- 更容易审查 prompt 注入顺序
- 更利于后续扩展和测试

## 6. 演进边界：为 richer tool 留口子，但本次不展开
本次不把所有工具改造成 richer tool，但会保持以下边界清晰：

```text
工具原始结果
  -> ToolExecutionResult
  -> preferredObservationText
  -> prompt 注入治理
```

未来 richer tool 升级时，可演进为：

```text
toolResult / structuredOutput / richerObservation
  -> ToolExecutionResult
  -> preferredObservationText
  -> prompt 注入治理
```

也就是说，本次治理的是“注入层消费方式”，未来再治理“工具层 observation 生产方式”，两者职责分离。

## 7. 测试验证重点
需要新增或补强的验证包括：

### 7.1 Prompt 变量验证
- 首轮 prompt 不应包含无意义的上一轮字段
- 后续轮 prompt 中 `memoryPrompt` 注入位置应明确可控
- 模板中显式占位符与运行时注入逻辑保持一致

### 7.2 重复注入验证
- `task` 与首条 USER memory 不应导致多次完全重复
- `lastObservation` 与最新 TOOL memory 的重复应被削弱
- `lastThought` 与最新 ASSISTANT memory 的重复应可控

### 7.3 回归验证
- 现有 ReAct Python 工具 live 测试不应因 prompt 治理而失去基本能力
- 第一阶段 recovery observation 行为保持有效
- Summary 阶段仍能正确消费主链路 memory 与 observation

## 8. 预期收益
完成后将获得：
- 更清晰的 prompt 输入层次
- 更低的上下文重复率
- 更稳的工具选型与后续推理质量
- 更好的 prompt 可读性与可调试性
- 为未来 richer tool observation、自定义 context 裁剪与更复杂 agent 链路打下干净基础
