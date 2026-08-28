## ADDED Requirements

### Requirement: Rich Tool 过程事实必须经统一记录入口持久化
系统 SHALL 为 Rich Tool 提供公共过程事实记录入口。该入口必须接收已由具体工具完成协议和业务语义校验的受控事件，并以 Tool Invocation 为范围持久化稳定事件身份、上游事件身份、单调 sequence、阶段、状态、受控消息、版本化 presentation 与可选 Artifact 关联。

#### Scenario: 已校验的 DeepSearch 阶段被记录并发布
- **WHEN** DeepSearch 接收到一个合法且未重复的阶段事件
- **THEN** 系统必须先追加对应 `runtime_event_ledger` 事实，并仅在事务提交成功后发布等价的 `TOOL_PROGRESS` Runtime Event

#### Scenario: 重复上游事件到达
- **WHEN** 同一 Tool Invocation 再次提交相同上游事件身份的过程事件
- **THEN** 系统必须不新增过程事实且不重复发布 `TOOL_PROGRESS`

### Requirement: Rich Tool 过程记录必须保持调用内顺序和展示安全边界
系统 MUST 拒绝同一 Tool Invocation 中 sequence 缺口或冲突的过程事件。公共记录入口不得解析具体 Rich Tool 的原始动态业务 payload，也不得将 Prompt、网页正文、模型原始响应、文件正文、本地路径、`storageKey` 或 `storageRef` 写入 Runtime Event 展示数据。

#### Scenario: 收到 sequence 冲突事件
- **WHEN** 新事件的 sequence 已被同一 Tool Invocation 的另一上游事件占用
- **THEN** 系统必须以受控协议错误拒绝该事件，并且不得覆盖已提交事实

#### Scenario: 具体工具映射展示数据
- **WHEN** DeepSearch 提供其阶段对应的受控 presentation
- **THEN** 公共记录入口必须保存并发布该受控 presentation，而不得将未映射的 Python 原始事件直接透传给前端

### Requirement: Rich Tool 业务服务只拥有专属语义
系统 SHALL 使具体 Rich Tool 业务服务保留协议校验、业务阶段白名单、专属执行状态、展示映射与 ReAct observation；其不得直接承担通用 `runtime_event_ledger` Repository 写入或通用 `TOOL_PROGRESS` 发布。

#### Scenario: DeepSearch 推进专属执行状态
- **WHEN** DeepSearch 合法阶段事件推进 Python execution ID、研究状态或终态字段
- **THEN** DeepSearch 专属服务必须更新其专属执行投影，同时通过公共过程记录入口写入通用过程事实
