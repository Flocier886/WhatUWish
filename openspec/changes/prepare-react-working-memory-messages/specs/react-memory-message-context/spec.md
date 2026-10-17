## ADDED Requirements

### Requirement: 主 ReAct 使用稳定的 SYSTEM
主 ReAct 在同一次 Run 中的每次模型工具决策请求 MUST 使用相同的 SYSTEM 指令。SYSTEM MUST NOT 包含当前用户任务、Ledger 历史、当前步骤、上一轮观察或运行内对话正文。
该指令 MUST 保留工具使用、独立工具并行、失败处理、停止条件和最终交付的通用规则。

#### Scenario: 多步工具决策
- **WHEN** 一次 Run 连续进行两次及以上模型工具决策
- **THEN** 每次请求的 SYSTEM 内容相同，步骤和工具结果只通过消息历史体现

### Requirement: 历史与当前任务作为独立消息输入
主 ReAct MUST 将当前用户任务作为 USER 消息输入；在现有 Ledger 历史文本非空时，MUST 将该文本作为独立的历史上下文消息放在当前任务之前，且 MUST NOT 将任务与历史重复拼入 SYSTEM。

#### Scenario: 存在同会话 Ledger 历史
- **WHEN** 当前 Run 启动且 `MemoryFacade` 返回历史注入文本
- **THEN** 模型收到稳定 SYSTEM、独立历史上下文消息和当前 USER 任务，当前任务只出现一次

#### Scenario: 没有历史
- **WHEN** 当前 Run 启动且历史注入文本为空
- **THEN** 模型收到稳定 SYSTEM 和当前 USER 任务，不添加空历史消息

#### Scenario: 当前任务与用户原话不同

- **WHEN** `AgentContext.task` 与 `AgentContext.query` 均非空且内容不同
- **THEN** 主 ReAct 在同一条 USER 消息中保留用户原话和当前任务，且不把它们写入 SYSTEM

### Requirement: 当前运行按原生消息续接
主 ReAct MUST 将模型返回的 ASSISTANT 工具调用和工具产生的 TOOL observation 按执行顺序加入后续模型请求，并保持 TOOL 消息与原始 toolCallId 的关联。

#### Scenario: 一步内有多个工具调用
- **WHEN** 一次模型响应包含多个原生工具调用且工具已返回 observation
- **THEN** 下一次模型请求保留该 ASSISTANT 工具调用消息及按调用顺序排列的对应 TOOL 消息，每条 TOOL 消息仍可关联自己的 toolCallId

### Requirement: 首步与后续步共用一份指令
主 ReAct MUST 以单一稳定模板生成 SYSTEM；配置中的旧式动态任务或记忆占位符 MUST NOT 使这些运行数据重新进入 SYSTEM。

#### Scenario: 读取旧式模板配置
- **WHEN** ReAct SYSTEM 配置包含旧式 `{{task}}`、`{{memory}}` 或类似动态占位符
- **THEN** 运行时使用稳定默认模板，模型请求的 SYSTEM 不包含这些动态运行数据
