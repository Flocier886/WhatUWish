# ReAct 决策治理与 Ledger 步级记录完整性设计

## 1. 设计目标

本次设计的核心不是再去改工具返回格式，而是补上当前主链路还缺的一层：

- 工具负责产出高质量结果
- ReAct 负责基于这些结果做出更稳的下一步决策
- Ledger 负责把每一步决策和执行轨迹完整留下来

设计目标如下：

- 提升失败恢复质量
- 减少重复无效调用
- 提升完成判定质量
- 保证每一步 `react_tool_ask` / LLM / Tool 都可追踪
- 不把工具特定逻辑重新塞回全局共享运行时

## 2. 当前问题拆解

### 2.1 现在的短板不在工具层，而在决策消费层
当前工具已经能返回：

- `llmObservation`
- `structuredOutput`
- `ledgerFacts`
- `artifactRefs`

但 ReAct 仍可能出现：

- 看见失败信息后没有真正换策略
- 明明已经拿到目录结构，却还在继续同类读取
- 完成目标后没有及时 Stop
- 读到部分成功信息后没有把“下一步约束”吃进去

说明现在缺的是一层“决策治理”，而不是继续在 ToolRunner 里补字符串。

### 2.2 当前 Ledger 的步级 LLM 记录不够稳
`recordLlmCall(...)` 的幂等键使用 `scene + step + requestId + model ...` 这一类组合时，容易在以下情况下误判重复：

- 同一步内发生多次 `react_tool_ask`
- 相同 `scene` 但属于不同轮次的真实决策
- 某些重试流程共享了同样的表面属性

结果是：

- 账本缺数据
- 回放失真
- 决策分析与记忆提取缺失关键事实

### 2.3 Live 测试里混入了“路径断言”而非“结果断言”
某些测试把：

- “必须经过 `artifact_save`”

写成了唯一成功条件。

但实际语义目标是：

- “最终成功保存产物”

因此需要把这类断言改为“目标语义完成”，而不是把某个工具名写死。

## 3. 总体方案

本次方案分三层推进：

### 3.1 决策治理层
在 ReAct 主链路中引入“决策状态感知”，让模型不是只看到原始上下文，还能看到：

- 上一步工具调用是否失败
- 失败类型和恢复建议
- 最近是否发生重复调用
- 最近几步是否没有新增有效进展
- 当前任务是否已经具备结束条件

这层不是给模型更多散乱文本，而是给它更明确的运行时决策信号。

### 3.2 Ledger 步级记录层
修复 `react_tool_ask` / LLM 账本记录幂等策略，保证：

- 每一步真实决策都有独立记录
- 不因过宽幂等键误去重
- 后续 Memory / Replay 能拿到完整轨迹

### 3.3 测试治理层
测试分两类处理：

- 不合理断言：放松到语义正确层
- 暴露真实问题的测试：保留并作为回归目标

## 4. 决策治理层设计

## 4.1 引入“决策治理摘要”，而不是写死工具规则
不在 `DefaultToolRunner` 或其他全局共享对象里写死：

- `file_read` 失败就必须怎样
- `file_search` 空结果就必须怎样

而是在 ReAct 决策层，根据通用信号生成治理摘要，例如：

- 最近一次工具调用失败，建议切换工具或修正参数
- 最近两次调用属于同类操作且没有新增结果，避免继续重复
- 已经找到目标文件并完成保存，应优先结束并总结

这是一层“通用决策提示”，不是“工具业务逻辑表”。

### 设计原因

- 避免把工具语义重新塞回全局共享层
- 新增工具时不需要去改全局 Runner
- 保持治理能力在 Agent 层，而不是工具执行层

## 4.2 新增“最近尝试轨迹”分析
ReAct 每一轮在 ask tool 前，分析最近若干步 `ToolExecutionResult`，提取：

- 最近工具名
- 最近参数摘要
- 最近状态：`success / failed / partial_success`
- 最近 `llmObservation`
- 是否与前一步相同工具、相近参数、相同失败结果
- 是否连续数步没有推进任务

建议形成一个轻量对象，例如：

- `RecentToolAttemptDigest`
- `DecisionGovernanceHint`

这类对象只存在于 ReAct 决策层，不下沉到通用 Runner。

## 4.3 失败恢复治理
对于最近一步失败或部分成功，ReAct 在下一轮应显式看到：

- 失败类型
- 恢复建议
- 当前不宜重复的调用方式

治理目标不是替模型做决定，而是减少它忽略失败上下文、继续原地打转的概率。

例如：

- `file_read` 路径不存在
  下一步更适合 `directory_list` / `file_search` / 路径修正，而不是再次原样读取
- `file_search` 无结果
  下一步更适合换目录、换关键词、读取上级 README，而不是继续同关键词空搜

这类建议应来自：

- 工具返回的结构化失败信息
- ReAct 决策治理层对最近轨迹的通用分析

而不是来自 ToolRunner 内部硬编码。

## 4.4 重复调用抑制
如果满足以下条件之一，应对下一轮决策施加明显约束：

- 同一工具连续调用，参数高度重复
- 前一次已明确失败且恢复条件未变化
- 前一次仅返回与当前任务无新增价值的信息
- 同类工具连续多次调用但没有新增 artifact / 关键事实

抑制方式可以是：

- 在 prompt 中加入治理提示
- 在 trace / debug 中显式记录“检测到重复调用风险”

必要时也可以在主链路中直接短路明显的同参重复调用，但本次优先建议先做“提示型治理”，避免过早把策略写死成硬规则。

## 4.5 完成态治理
当前存在“已经完成目标仍继续调用工具直到 `max_step_reached`”的问题。

因此需要增加完成态判断信号，例如：

- 目标要求保存摘要，而产物已经成功写出
- 目标要求读取并总结，而关键信息已取得且最终回答可生成
- 已经有足够事实支撑最终回复，不需要再继续探索

完成态治理的作用是：

- 提示模型优先 Stop / Final Answer
- 降低无意义后续步骤
- 提升结果稳定性和 token 利用率

## 5. Prompt 注入设计

## 5.1 在 ReAct ask-tool prompt 中增加治理区块
建议新增一个明确区块，例如：

- `decision_governance`
- `recent_attempts_summary`
- `completion_guard`

内容应简洁、结构化，避免再次把 prompt 搞脏。

建议只包含：

- 最近一步或最近两步关键信息
- 是否存在重复调用风险
- 是否存在恢复方向建议
- 是否已经接近完成任务

不建议把全部历史展开。

## 5.2 保持与现有 Prompt 去重治理兼容
前一轮已经治理过：

- `memory`
- `lastObservation`
- `lastThought`
- `memoryPrompt`

本次新增治理区块时必须遵守：

- 不重复抄写 `memory` 全文
- 不重复抄写上一条 TOOL message 全文
- 只输出压缩后的“决策信号”

## 6. Ledger 记录完整性设计

## 6.1 LLM / `react_tool_ask` 幂等键重设计
当前问题在于幂等键粒度过粗。

本次建议把 LLM 调用幂等键改为更明确的“单次调用实例”维度，优先包含：

- `runId`
- `scene`
- `step`
- 调用序号或显式 `llmCallId`

如果当前链路还没有显式 `llmCallId`，建议在发起 LLM / tool ask 请求时生成并带入 attributes。

### 推荐方向

优先方案：

- 在调用侧生成 `llmCallId`
- `recordLlmCall(...)` 使用 `llmCallId` 作为主要幂等依据

兼容方案：

- 若没有 `llmCallId`，则退化使用 `runId + scene + step + request fingerprint`

这样可以避免不同真实调用被误折叠。

## 6.2 Tool 记录与 LLM 记录对齐 step 语义
当前 Tool 侧已经按 `toolCallId + step` 这类粒度落账本，LLM 侧也应尽量做到同一层次的可追踪性。

目标是让一次 ReAct 循环具备完整闭环：

- 第 N 步 ask tool
- 第 N 步执行某个 tool
- 第 N 步得到 observation
- 第 N+1 步继续决策

## 6.3 为后续 Replay / Memory 预留分析字段
在 `ext` 或稳定字段中，建议保留：

- `scene`
- `step`
- `llmCallId`
- `decisionGovernanceHint`
- `toolCallId`
- `completionState`

这样以后做 Replay 和 Session Memory 提取时，不需要再从日志字符串里反推。

## 7. Live 测试治理设计

## 7.1 语义等价断言放松
对于“保存产物”这类目标，测试应允许：

- `artifact_save`
- `file_write`

等语义等价路径。

校验重点改为：

- 最终是否产生目标文件
- 是否完成最终回答
- 是否保留了必要的工具轨迹

## 7.2 保留真实回归目标
以下问题不能通过“放松断言”掩盖：

- 缺失文件后没有恢复到真实 README
- 已有足够信息后仍不断重复同类工具
- 最终没有 Stop，而是被 `maxStep` 打断
- `react_tool_ask` 的账本轨迹不完整

这些应继续作为必须修复的真实问题。

## 8. 代码职责边界

### ReAct 层负责

- 决策治理摘要生成
- 最近尝试轨迹分析
- 完成态判断信号
- 在 ask-tool prompt 中注入治理信息

### ToolRunner 层负责

- 工具执行
- 结果归一
- 运行时异常兜底

### Tool 层负责

- Observation
- 结构化结果
- 失败语义

### Ledger 层负责

- 每一步事实持久化
- 幂等控制
- 为 Memory / Replay 保留可分析轨迹

## 9. 测试策略

### 9.1 单元测试

- 决策治理摘要生成测试
- 重复工具调用识别测试
- 完成态识别测试
- `recordLlmCall(...)` 新幂等键测试
- `react_tool_ask` 多次同 step 记录测试

### 9.2 Live 测试

- `shouldRunReactFlowAndCallPythonWorkspaceTools`
  重点看是否减少重复读取并更稳定结束
- `shouldRecoverAfterMissingFileReadAndFinishTask`
  重点看是否从失败恢复到真实路径并完成保存
- `shouldRecoverAfterEmptySearchResultAndContinueTask`
  重点看是否允许语义等价保存路径

## 10. 设计结论

这次改造的本质是：

**把项目当前的短板，从“工具协议层优化”推进到“Agent 决策治理层优化”。**

完成后系统应具备以下特征：

- 工具结果质量继续保持
- 主链路更少原地打转
- 失败恢复更像“真正理解上下文后换策略”
- 账本保留完整决策轨迹
- 后续 React 提升、Memory 抽取、Replay 分析都能建立在更稳的基础上
