## ADDED Requirements

### Requirement: 新执行必须持久化 LLM 与工具调用关联
系统 SHALL 为同一次 LLM 决策触发的每条新 tool invocation 保存父 LLM invocation 标识，并保留现有 runId、stepNo、toolCallId 和幂等语义。

#### Scenario: 一次 LLM 调用触发多个工具
- **WHEN** 一次已落账的 LLM invocation 返回多个 tool call，运行时依次或并行执行这些工具
- **THEN** 每条 tool invocation SHALL 保存同一个父 LLM invocation 标识，并保留各自不同的 toolCallId 和稳定分发顺序

#### Scenario: 非 LLM 触发的工具调用
- **WHEN** 工具调用没有可证明的父 LLM invocation，例如系统初始化或兼容入口直接调用工具
- **THEN** 系统 SHALL 允许父 LLM invocation 标识为空，并 SHALL NOT 虚构关联记录

### Requirement: 系统必须提供批量执行结构读取
系统 SHALL 提供按 session 或 run 批量读取 run、LLM invocation、tool invocation 与 artifact 的服务，并以稳定顺序输出关联后的执行结构。

#### Scenario: 构建包含多个历史 run 的执行结构
- **WHEN** 调用方按 session 请求最近历史执行
- **THEN** 系统 SHALL 批量读取所选 run 的 LLM、tool 和 artifact，不得通过逐 run 查询完整视图形成 N+1 持久化访问

#### Scenario: artifact 归属到工具调用
- **WHEN** artifact 记录关联了 toolInvocationId
- **THEN** 执行结构 SHALL 将该 artifact 归属到对应 tool invocation，并保留其 run 级归属

### Requirement: 历史关联缺失必须受控降级
系统 SHALL 对未保存父 LLM invocation 的历史工具记录保留关联不确定性，而不是编造父子关系。

#### Scenario: 可由完整事实证明的历史关联
- **WHEN** 历史 toolCallId 能与同 run 内完整 LLM response payload 中的 tool call 唯一匹配
- **THEN** 读取模型 MAY 标记该关联为推断关联，并 SHALL 保留其推断来源

#### Scenario: 无法证明的历史关联
- **WHEN** 历史工具记录不存在父 LLM invocation 标识且无法唯一匹配完整事实
- **THEN** 读取模型 SHALL 将其作为 orphan tool 输出，并 SHALL 标记关联不可用
