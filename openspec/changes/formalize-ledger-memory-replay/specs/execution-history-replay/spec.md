## ADDED Requirements

### Requirement: 系统必须将 run 账本投影为有序回放事件
系统 SHALL 将一个 run 的 LLM、tool、artifact、最终结果和失败事实投影为稳定顺序的领域回放事件，而不是仅返回散乱表记录。

#### Scenario: 正常 ReAct run 的历史回放
- **WHEN** 调用方请求一个包含 LLM 调用、工具调用和 artifact 的历史 run
- **THEN** 系统 SHALL 按执行顺序生成 LLM、tool、artifact 与最终结果事件，并为每个事件保留来源 run/cycle/tool/artifact 指针

#### Scenario: 关联缺失的历史工具
- **WHEN** 历史 tool invocation 没有可证明的父 LLM invocation
- **THEN** 系统 SHALL 以 orphan tool 事件输出该工具结果，不得因关联缺失丢弃真实工具事实或伪造 LLM cycle

### Requirement: 默认工具回放必须提供受控的模型可见结果
系统 SHALL 为普通工具提供默认回放投影，包含工具名、受控参数信息、llmObservation 或错误信息和可见 artifact refs。

#### Scenario: 工具成功且返回 observation
- **WHEN** 普通工具调用成功并保存 llmObservation
- **THEN** 默认 projector SHALL 将该 observation 作为工具结果事件的主要展示内容，并附带可见 artifact refs

#### Scenario: 工具失败
- **WHEN** 工具调用失败且保存错误码或错误信息
- **THEN** 默认 projector SHALL 生成明确失败事件，不得将失败伪装为成功 observation

### Requirement: artifact 回放必须只暴露真实可交付对象
系统 SHALL 在回放中只引用可见、未删除、真实可寻址的 artifact，并使用最终结果选择协议或受控回退规则确定交付文件。

#### Scenario: 最终结果明确选择 artifact
- **WHEN** run 最终总结中明确选择一个或多个可交付 artifact
- **THEN** 回放 SHALL 只附带被选择且仍然有效的 artifact refs

#### Scenario: 最终结果未选择 artifact
- **WHEN** run 存在可交付 artifact 但最终总结没有有效选择
- **THEN** 回放 SHALL 按稳定回退规则附带可见 output artifact，并标识为非显式选择

### Requirement: 回放必须为缺失结论提供受控兜底
系统 SHALL 在没有可读最终事件时，使用 run summary、错误信息或明确的空结果生成可读的最终回放事件。

#### Scenario: 中间事件存在但最终结果缺失
- **WHEN** run 账本存在 LLM/tool 事实但没有可读 final result 事件
- **THEN** 系统 SHALL 生成基于 run summary 的 fallback final event，并标识其来源

#### Scenario: run 失败且没有最终摘要
- **WHEN** run 状态为失败且 final summary 为空
- **THEN** 系统 SHALL 生成包含错误码、错误信息和失败状态的 fallback event

### Requirement: 回放必须支持 rich tool 扩展而不预置无主实现
系统 SHALL 提供按 toolName 或结构化结果类型注册的 replay projector 扩展点；未注册工具必须使用默认 projector。

#### Scenario: 未注册的普通工具
- **WHEN** 回放遇到没有专用 projector 的工具
- **THEN** 系统 SHALL 使用默认 projector 且成功输出通用回放事件

#### Scenario: 未来注册专用 rich tool projector
- **WHEN** 某个真实 rich tool 注册专用 projector
- **THEN** 回放服务 SHALL 使用该 projector 扩展展示 payload，同时保持公共事件类型、顺序和来源指针契约

### Requirement: 回放是展示型事实投影
系统 SHALL 将回放限制为持久化事实的读取和投影，不得在回放过程中重新执行工具、调用 LLM 或读取 artifact 全文。

#### Scenario: 请求历史 run 回放
- **WHEN** 调用方请求历史 run 的 replay events
- **THEN** 系统 SHALL 仅使用账本、受控 artifact 元数据和最终摘要构建结果，不得产生新的 tool invocation、LLM invocation 或 artifact ledger 记录
