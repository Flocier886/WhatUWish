## ADDED Requirements

### Requirement: 系统持久化最小且通用的运行事件事实
系统 SHALL 新增 `runtime_event_ledger`，用于保存 Rich Tool 执行期间的关键、追加式运行事实。每条事实 MUST 关联其 `run_id`、`session_id`、`request_id` 和 `tool_invocation_id` 中可用的归属标识，并至少保存 `sequence`、`upstream_event_id`、`event_type`、`stage`、`status`、`occurred_at`、`recorded_at`、受控 `message`、受控展示数据版本/载荷、可选 `artifact_id` 与受控错误信息。

该表 SHALL 是通用运行时基础设施，不得包含仅属于 DeepSearch 或其他具体 Rich Tool 的领域业务字段。新表及其字段、索引、外键的数据库 DDL MUST 具有准确的中文 `COMMENT`。

#### Scenario: 持久化一个合格的 Rich Tool 运行事实
- **WHEN** 某 Rich Tool 产生通过其专属适配层校验的阶段事件
- **THEN** 系统 MUST 追加一条带归属、序号、事件身份、阶段、状态和发生时间的 `runtime_event_ledger` 记录
- **THEN** 该记录 MUST 只携带受控的展示补充和必要关联，而不依赖具体工具的专属业务列

#### Scenario: 检查数据库职责注释
- **WHEN** 数据库迁移创建或变更新的运行事件事实表、字段、索引或外键
- **THEN** 对应 DDL MUST 使用中文 `COMMENT` 说明该对象的职责或语义

### Requirement: 系统以调用内序号和上游事件身份实现幂等与有序
系统 MUST 对 `(tool_invocation_id, sequence)` 与 `(tool_invocation_id, upstream_event_id)` 建立唯一性保护。系统 SHALL 只接受同一工具调用内符合协议的正整数 `sequence`，并以已持久化事实作为判断重复、冲突、倒退和可接受连续性的依据。

重复上游事件 MUST 不重复写入、不重复改变投影状态且不重复发布 Runtime SSE。若同一上游事件身份对应不同内容、事件序号倒退或协议要求的顺序无法满足，系统 MUST 产生受控协议失败，不得伪造或覆盖既有事实。

#### Scenario: SSE 重连重投已处理事件
- **WHEN** 同一 `tool_invocation_id` 再次收到已有 `upstream_event_id` 的事件
- **THEN** 系统 MUST 识别为幂等重复
- **THEN** 系统 MUST 不新增事实记录且不再次发布该事件

#### Scenario: 收到冲突或倒退事件
- **WHEN** 同一工具调用收到与已保存序号或上游事件身份冲突的事件
- **THEN** 系统 MUST 拒绝把该事件写成新的成功事实
- **THEN** 系统 MUST 将其收口为不泄露原始载荷的受控协议失败

### Requirement: 系统先提交事实再发布运行时事件
每个可发布的运行事实 MUST 在数据库事务成功提交后才通过 Java Runtime SSE / 运行输出机制对外发布。与同一上游事件相关的执行投影更新、artifact 关联和事实追加 MUST 在发布前成功完成。

持久化或事务提交失败时，系统 MUST 不发布表示该事件已成功处理的 Runtime SSE。发布失败时，系统 MUST 保留已提交的数据库事实且不得回滚；后续读取或重连恢复 MUST 以持久化事实为准。

#### Scenario: 事务成功后发布事件
- **WHEN** 一个已校验事件的事实追加、关联更新和事务提交均成功
- **THEN** 系统 MUST 在提交后发布对应的 Java Runtime SSE

#### Scenario: 事实持久化失败
- **WHEN** 事件事实插入、关联更新或事务提交失败
- **THEN** 系统 MUST 不发布表示该事件已成功处理的 Java Runtime SSE

#### Scenario: Runtime SSE 发布失败
- **WHEN** 事件相关事实已经提交但 Java Runtime SSE 发布失败
- **THEN** 系统 MUST 保留已提交的事实和关联状态
- **THEN** 系统 MUST 不回滚已提交的数据库事务

### Requirement: 运行事件载荷遵守内容与安全边界
`runtime_event_ledger.payload_json` SHALL 仅保存版本化、限长、白名单化的展示级补充数据，且 `message`、错误码和错误信息 MUST 为受控内容。系统 MUST 拒绝或剥离网页全文、完整报告、完整证据、完整 prompt、原始模型响应、token 明细、认证信息、密钥、本地绝对路径、原始 HTTP body 及等价敏感内容。

完整可复用内容 MUST 继续通过 `artifact_ledger` 与 artifact storage 管理，不得作为运行事件、默认 Runtime SSE 或默认 Replay 载荷的一部分。

#### Scenario: 事件携带受控统计数据
- **WHEN** 专属适配层从上游事件提取候选数、抓取数、验证数或同等展示统计
- **THEN** 系统 MUST 将其作为带 schema version 的受控 payload 保存

#### Scenario: 上游事件携带长文本或敏感字段
- **WHEN** 上游事件包含网页正文、完整报告、完整 prompt、原始响应或敏感字段
- **THEN** 系统 MUST 不将该内容写入运行事件事实、Runtime SSE 或默认 Replay 载荷

### Requirement: 运行事实可按调用稳定读取并关联现有 artifact 账本
系统 SHALL 提供 application/domain 层的受控读取能力，使后续 Runtime Event 或 Replay 投影能够按 tool invocation 和稳定 `sequence` 读取已提交事实。若运行事实声明 artifact，系统 MUST 关联既有 `artifact_ledger` 的 artifact 身份，不得创建第二套 Rich Tool artifact 元数据账本。

#### Scenario: 按调用读取事实顺序
- **WHEN** 读取一个工具调用的运行事实
- **THEN** 系统 MUST 按 `sequence` 升序返回已提交记录

#### Scenario: 运行事实关联 artifact
- **WHEN** 某个已登记 artifact 对应一个运行阶段事件
- **THEN** 该运行事件事实 MUST 保存对既有 artifact 账本记录的关联

