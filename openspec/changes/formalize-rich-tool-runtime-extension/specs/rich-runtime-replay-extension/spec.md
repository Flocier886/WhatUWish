## ADDED Requirements

### Requirement: Rich Tool 过程回放必须通过可注册扩展恢复
系统 SHALL 提供与普通 Tool Replay 并行的 Rich Runtime Replay 扩展合同和 Registry。每个 Rich Tool Projector 必须声明自己支持的过程事实范围，并输出通用 Rich Runtime Projection；History Query 不得直接依赖某个具体 Rich Tool 类型。

#### Scenario: History Query 回放包含 DeepSearch 过程
- **WHEN** 用户查询一个包含 DeepSearch Tool Invocation 的历史 Run
- **THEN** History Query 必须经 Rich Replay Registry 获取 DeepSearch 的过程 Projection，并返回与 Live 可识别一致的 `TOOL_PROGRESS` 事件

#### Scenario: 新 Rich Tool 注册回放能力
- **WHEN** 后续 Report 或图片生成实现自己的 Rich Replay Projector
- **THEN** 系统必须能够通过 Registry 纳入其 Projection，而无需修改 `RuntimeHistoryQueryService` 的具体工具依赖

### Requirement: Rich Replay Projector 必须隔离具体工具事实
系统 MUST 让每个 Rich Replay Projector 仅处理自己的受支持 `eventType` 或等价明确范围。一个工具的过程事实不得被另一个工具恢复为错误的 presentation、工具名或阶段。

#### Scenario: Run 同时包含不同 Rich Tool 事实
- **WHEN** 一个历史 Run 中同时存在 DeepSearch 和未来 Rich Tool 的过程事实
- **THEN** DeepSearch Projector 必须只恢复 `deep_search_stage` 事实，其他事实必须交由对应 Projector 或作为受控不完整数据处理

### Requirement: 通用时间线装配不得认识具体 Rich Tool
系统 SHALL 让 Runtime Replay Assembler 只根据通用 Rich Projection 的 `toolInvocationId`、顺序和 Runtime Event 合并过程事件，不得 import DeepSearch、Report 或图片生成的 Projection 类型。

#### Scenario: Rich Progress 插入基础工具终态前
- **WHEN** Rich Projection 与通用 Tool Result 具有相同 Tool Invocation 关联
- **THEN** Assembler 必须按调用内 sequence 将所有过程事件插入对应 `TOOL_RESULT` 前，并重新生成 Run 内连续 Runtime Event sequence

#### Scenario: 已提交 Progress 没有对应 Tool Result
- **WHEN** Rich Projection 含有无法关联基础 Tool Result 的已提交过程事实
- **THEN** Assembler 必须保留这些过程事件并将回放标记为数据不完整，而不得丢弃已提交事实或伪造终态
