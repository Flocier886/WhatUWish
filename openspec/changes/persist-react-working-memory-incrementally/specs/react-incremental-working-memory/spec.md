## ADDED Requirements

### Requirement: 主 ReAct 新消息先写入工作记忆
启用工作记忆时，系统 SHALL 将主 ReAct 新产生的 Ledger 冷启动过渡消息、当前 USER、模型 ASSISTANT 和最终 TOOL observation 逐条提交到 `memory_message`，然后才将该消息加入可续接的模型上下文。SummaryAgent 的独立消息 MUST NOT 写入此主 ReAct 轨迹。

#### Scenario: 当前任务和模型回答
- **WHEN** 新 Run 加载完历史且开始执行主 ReAct
- **THEN** 当前 USER 在首次模型调用前完成持久化，模型产生的 ASSISTANT 在后续工具调用、模型决策或最终结果使用前完成持久化

#### Scenario: 工具 observation
- **WHEN** 工具执行产生模型下一步可见的最终 observation
- **THEN** 系统先保存与该工具调用 ID 配对的 TOOL 消息，再将同一份 observation 加入 ReAct 上下文

#### Scenario: 写入失败
- **WHEN** 任意新消息无法持久化
- **THEN** 当前 Run SHALL 停止依赖该消息的后续 ReAct 执行并进入失败处理，已提交的 Ledger 和其他工作记忆消息 SHALL 保留

### Requirement: 增量轮次状态与幂等
系统 SHALL 使用现有工作记忆 turn/message 结构保存未完成增量；普通成功收口只确认状态，不得再次批量插入同一轨迹。相同逻辑消息的重试 MUST 不产生重复行，冲突内容 MUST 显式失败。

#### Scenario: 成功收口
- **WHEN** ReAct 已提交最终 ASSISTANT 且整条工作流成功完成
- **THEN** 活动 BUILDING 段转为 READY，消息行不重复写入，SummaryAgent 结果不成为第二条工作记忆终答

#### Scenario: 失败或步数耗尽
- **WHEN** ReAct 异常、工作流失败或达到最大步数
- **THEN** 已提交的 BUILDING 消息保留，系统 MUST NOT 将该段标记为成功完成的 READY 轮次

#### Scenario: 重复请求和消息重试
- **WHEN** 相同请求或同一段序号再次尝试写入
- **THEN** 相同消息 SHALL 返回已有提交结果而不新增行；不同消息 SHALL 报冲突，重复请求 MUST NOT 重新执行工具副作用

### Requirement: 中断进度安全恢复
新 Run SHALL 按原有顺序加载旧 READY 消息及以前 Run 已提交的 BUILDING 安全前缀。系统 MUST 保持工具调用与 TOOL 结果的完整配对，不得把未完成调用伪装成成功。

#### Scenario: 进程中断后的新请求
- **WHEN** 上一 Run 留下已提交 USER、完整工具调用组或最终 ASSISTANT 的 BUILDING 消息，随后以新请求启动同一 session
- **THEN** 这些可组成合法输入的消息 SHALL 在当前 USER 之前按原顺序注入

#### Scenario: 工具批次部分提交
- **WHEN** BUILDING 轮次尾部包含尚未取得全部 TOOL 结果的 ASSISTANT 工具调用组
- **THEN** 加载结果 SHALL 截止于该组之前；已提交行仍保留用于诊断或后续旧记忆查询

#### Scenario: 兼容旧投影
- **WHEN** session 只有本变更之前写入的 READY 轮次
- **THEN** 系统 SHALL 继续按原有角色、顺序、工具调用 ID 和来源键恢复消息

### Requirement: 压缩与增量写入连续
压缩触发条件、微压缩、摘要与安全裁剪算法 SHALL 保持现有行为。成功压缩时，系统 SHALL 在同一事务内失效本次投影涉及的旧 READY、以前 Run 的 BUILDING 与当前 BUILDING 段，并保存新的 READY 投影；后续新消息 SHALL 写入新的 BUILDING 段。

#### Scenario: 当前轮次中触发压缩
- **WHEN** 模型决策前触发压缩且当前 USER 或其他消息已提交到 BUILDING 段
- **THEN** 压缩后的 READY 投影 SHALL 包含经过压缩算法处理后的完整当前输入，旧活动段成为 INVALID，下一条消息写入新段

#### Scenario: 压缩写入失败
- **WHEN** 旧段失效和新投影写入的事务失败
- **THEN** 原有 READY、BUILDING 及内存输入 SHALL 保持不变，后续消息仍写原活动段，系统 MUST NOT 使用未持久化的压缩结果

#### Scenario: 压缩后无新增消息
- **WHEN** 压缩已成功，但本轮结束前没有新 ReAct 消息
- **THEN** 新 READY 投影 SHALL 可直接被后续 Run 加载，系统 MUST NOT 创建空的增量段

### Requirement: 运行事件边界清晰
系统 SHALL 保证主 ReAct 后续决策及最终结果使用已提交的消息，并保持现有 Ledger/Runtime Event 与工作记忆的独立职责。系统 MUST NOT 将独立发布的 LLM 或工具过程事件宣称为受工作记忆提交顺序保护。

#### Scenario: 最终结果
- **WHEN** 主 ReAct 产生用于终答的 ASSISTANT 消息
- **THEN** 该消息 SHALL 在 ReAct 完成事件和工作流最终结果写出之前完成工作记忆提交

#### Scenario: 独立过程事件
- **WHEN** 模型调用或工具执行器先于 ReAct 消息追加发布 Ledger/Runtime Event
- **THEN** 前端仍 SHALL 通过现有运行事实协议展示这些事件，且 MUST NOT 从工作记忆表直接读取或推断事件内容
