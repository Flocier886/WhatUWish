# 改进工具层 LLM Observation 质量

## 概述
当前 ReAct 主链路在工具调用后，会把 `ToolExecutionResult.llmObservation` 作为 TOOL message 写回给大模型，并作为 `lastObservation` 支撑下一步决策。这个协议本身没有问题，问题出在部分工具的 `llmObservation` 写得过于简略：真实可用的数据放在 `toolResult`、`structuredOutput` 或 Python 工具的 `output` 中，但大模型实际只能看到“已读取”“已搜索”“已列出”这类状态句。

这会直接导致主智能体无法基于工具结果继续推理，表现为重复调用同一个工具、错误判断“还没拿到信息”、或者在 live 测试中走到最大步数。这个问题不是 ReAct 决策层单独能力不足，而是工具层没有把“可供下一轮判断的有效事实”放进 LLM 可见通道。

本次变更要把工具层 observation 重新整理为正式协议：每个工具必须根据自身结果，返回对大模型有决策价值的 `llmObservation`，而不是只返回执行状态。

## 当前问题
### 1. LLM 可见内容和工具真实结果脱节
当前主链路优先消费 `llmObservation`：

- ReAct TOOL message 使用 `ToolExecutionResult.llmObservation`
- `lastObservation` 也使用同一观察文本
- `structuredOutput` 主要用于系统记录、结构化结果和后续 ledger/replay，不会自动进入模型上下文

因此，只要工具显式设置了一个简短 `llmObservation`，就会挡住 `toolResult` 或 `structuredOutput` 中的真实内容。

### 2. 部分工具 observation 只有状态，没有事实
典型问题包括：

- 文件读取工具只说“已成功读取文件”，但不把文件内容摘要或预览给 LLM
- 目录列表工具只说“已列出目录”，但不把目录项给 LLM
- 搜索工具只说“找到 N 条”，但不把命中的路径、行号、片段给 LLM
- skill 文件工具只说“已读取/已搜索”，但不把 `SKILL.md`、引用文件内容或命中片段给 LLM

这些 observation 对日志有用，但对下一步推理不够。

### 3. Python 工具同样属于生产运行时
Python 工具不是测试辅助脚本，而是 agent 能力体验的一部分。Python 工具返回的 `llmObservation` 质量，会直接影响 Java ReAct 主链路的下一步推理质量。

因此，本次不能只改 Java skill 工具，也要同步检查 Python 工作区工具、搜索工具、artifact 工具和 skill script runner 的 observation。

## 目标
- 为工具层建立明确的 observation 质量规则
- 让 Java skill 工具返回包含真实内容、路径、命中片段、脚本输出、产物引用等有效信息的 `llmObservation`
- 让 Python 工具返回包含内容预览、目录树、搜索命中、产物内容预览等有效信息的 `llmObservation`
- 保持 `structuredOutput` 继续承载结构化数据，不把大段 JSON 原样塞给 LLM
- 只做工具返回语义整理，不重写 ReAct 算法、不重做 ledger/artifact 大架构
- 用测试明确防止以后再次出现“observation 只有状态句”的回退

## 非目标
- 本次不改造 ReAct 决策流程和 prompt 架构
- 本次不重做 ledger、artifact、memory 的整体设计
- 本次不把所有 `structuredOutput` 自动拼进 observation
- 本次不引入新的大型结果协议或全局格式化框架
- 本次不恢复旧的 skill 子空间执行链路为默认主链路
- 本次不追求把所有工具输出完整无截断地塞进上下文

## 变更范围
本次变更包括：

- Java skill 工具：
  - `skill_tool`
  - `skill_read_tool`
  - `skill_list_directory_tool`
  - `skill_glob_tool`
  - `skill_grep_tool`
  - `skill_script_runner_tool`
- Java 适配工具：
  - `PythonToolAdapter`
  - `McpToolAdapter` 的基础 observation 兜底策略
- Python 工具：
  - `file_read`
  - `directory_list`
  - `file_search`
  - `artifact_read`
  - `web_search` / `web_fetch` 的摘要型 observation
  - `skill_script_runner`
- 测试：
  - Java 工具 observation 单元测试
  - Python 工具 observation 单元测试
  - ReAct skill live 测试的回归断言

## 设计原则
### 1. Observation 是给 LLM 下一步决策看的
`llmObservation` 必须回答一个问题：模型看完这段文本后，能不能继续完成任务？

如果不能，那它就是低质量 observation。

### 2. Observation 不是日志状态句
可以包含执行状态，但不能只有状态。成功 observation 至少应包含一种有效事实：

- 读取到的内容预览
- 搜索命中的路径、行号、片段
- 目录项列表
- 脚本 stdout / stderr 摘要
- 生成的 artifact refs
- 失败原因和可执行的下一步建议

### 3. Structured output 不是 LLM observation 的替代品
`structuredOutput` 保留给系统层、ledger、debug、后续 replay/artifact 对接使用。工具不能因为已经写了 `structuredOutput`，就把 `llmObservation` 写成空泛状态句。

### 4. 输出需要可控截断
Observation 应该提供足够信息，但不能无限膨胀。大文件、大目录、大量搜索结果需要截断，并明确告诉 LLM：

- 当前展示了多少条
- 总数是多少
- 后续应该读取哪个路径或缩小哪个查询

### 5. 工具层负责自己的语义
全局 runner 不应该替每个工具猜测“什么内容对 LLM 有用”。工具最清楚自己的结果结构，因此 observation 的主要组织责任应留在工具实现内部。

## 预期结果
完成后，ReAct skill live 测试中，模型在读取 `SKILL.md` 或引用文件后能直接看到实际内容，不应再因为 observation 太空而反复读取同一文件。Python 工作区工具调用后，模型也能从 observation 中看到文件内容、目录结构、搜索命中等关键信息。

这次变更的成功标准不是“工具调用成功”，而是“工具调用后的 observation 足够支撑下一步推理”。
