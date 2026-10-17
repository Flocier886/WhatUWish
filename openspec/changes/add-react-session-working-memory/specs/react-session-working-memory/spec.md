## ADDED Requirements

### Requirement: 独立保存可恢复的会话工作记忆
系统 MUST 按 `sessionId` 保存主 ReAct 的有序 turn/message 投影，至少保留 USER、ASSISTANT、TOOL 角色、正文、ASSISTANT 工具调用及 TOOL 的 `toolCallId`。工作记忆 MUST 与 Ledger 运行事实和 Artifact 正文分开存储；压缩后旧消息 MUST 保留但不再属于可注入的 READY 投影。

#### Scenario: 成功轮次跨 Run 续接
- **WHEN** 同一会话的一个 ReAct 轮次正常完成，随后启动下一轮
- **THEN** 下一轮按原顺序载入上一轮的工作记忆消息，工具调用及对应 TOOL 消息仍可恢复

#### Scenario: 进程重启后续接
- **WHEN** 成功轮次写入 MySQL 后服务重启并收到同一会话的新请求
- **THEN** 新请求从数据库恢复 READY 投影，无需依赖上个进程的内存状态

### Requirement: 工作记忆优先且旧会话平滑过渡
ReAct 启动时 MUST 优先使用当前会话的 READY 工作记忆，不得同时再次注入 Ledger 历史；仅当 READY 投影为空时，MUST 使用现有有预算的 Ledger 历史作为标明来源的过渡消息，并在首次成功写入工作记忆时保留这段上下文。当前请求 MUST 只追加一次，当前请求已写入的 turn MUST 不作为自身的历史重复载入。

#### Scenario: 已有 READY 工作记忆
- **WHEN** 工作记忆与 Ledger 历史都存在
- **THEN** 模型只收到工作记忆前缀和一次当前 USER 请求，不再收到独立 Ledger 历史文本

#### Scenario: 旧会话首次使用新机制
- **WHEN** 工作记忆为空但 Ledger 有旧会话历史
- **THEN** 模型收到一条受现有预算约束的历史上下文消息，并在本轮成功后由新投影承接

### Requirement: 成功轮次仅追加主 ReAct 新增消息
普通轮次 MUST 以 `requestId` 幂等追加本轮新增的 ReAct 消息，不能再次写入已加载的历史前缀；只有主 ReAct 产生正常无工具调用终答且整条现有工作流成功结束，才写入该轮成功增量。后置 SummaryAgent 的摘要消息 MUST NOT 再作为第二个终答进入工作记忆；异常失败或步数耗尽 MUST NOT 写成成功 turn。

#### Scenario: 一轮多步工具调用后成功
- **WHEN** ReAct 完成工具调用并给出正常终答，后续工作流成功收口
- **THEN** 新 turn 包含本轮 USER、ASSISTANT/TOOL 轨迹及一条 ReAct 终答，不重复保存历史前缀或 SummaryAgent 终答

#### Scenario: 重试、失败和步数耗尽
- **WHEN** 相同 `requestId` 重试写入，或本轮异常结束，或仅因达到最大步数而结束
- **THEN** 已写成功 turn 不重复创建，失败及步数耗尽的本轮增量不被标记为成功记忆

### Requirement: 主 ReAct 运行中按上下文预算压缩
每次主 ReAct 模型决策前 MUST 根据可配置的模型上下文窗口估算稳定 SYSTEM、工具定义及当前消息所占预算。系统 MUST 借鉴新版 master 的顺序：先清理较旧的 TOOL 正文；仍达阈值时，对中间历史生成压缩摘要并保留近期消息；摘要失败时在可恢复错误下使用本地降级。压缩边界 MUST 保持 ASSISTANT 工具调用与对应 TOOL 消息配对，保留最新用户任务和继续执行所需的近期上下文。

#### Scenario: 历史 TOOL 正文占用过大
- **WHEN** 较旧 TOOL observation 可清理且清理后低于阈值
- **THEN** 旧 TOOL 正文替换为明确占位文本，`toolCallId` 与其 ASSISTANT 调用仍保留，当前模型继续执行

#### Scenario: 清理后仍超阈值
- **WHEN** 上下文仍达到压缩阈值且摘要模型返回有效摘要
- **THEN** 模型下一次决策使用压缩摘要和保留的近期消息，SYSTEM 与工具定义仍按原流程提供

#### Scenario: 摘要调用暂时失败
- **WHEN** 压缩摘要超时或发生可恢复错误
- **THEN** 使用本地摘要或按工具配对边界裁剪旧消息继续执行，并记录所用策略

### Requirement: 压缩即时更新投影与本轮上下文
有效压缩 MUST 将旧 READY turn 标记为失效并追加新的 READY 压缩投影，同时替换本轮 ReAct 消息列表和后续增量的基准前缀；旧消息与压缩策略记录 MUST 保留以供未来查询和诊断。数据库记忆写入故障不得把工作记忆误报为已持久化，也不得让可执行的主 ReAct 因记忆投影故障直接失败。

#### Scenario: 同一 Run 中途压缩后继续调用模型
- **WHEN** 一轮工具执行后，下一次模型决策前触发有效压缩
- **THEN** 该次模型请求看到压缩后的消息；成功轮次只追加压缩之后新增的消息，不重复写入压缩投影

#### Scenario: 压缩后查询旧记录
- **WHEN** 旧 READY turn 被新压缩投影取代
- **THEN** 旧 turn/message 仍在数据库中且不进入后续默认工作记忆加载

### Requirement: 工作记忆不改变现有交付合同
新增工作记忆和压缩 MUST NOT 改变 Ledger 的运行事实、Artifact 交付选择、最终结果的 Live SSE 与 History Replay 数据合同，也不得新增前端直读工作记忆表或 Artifact 正文的路径。

#### Scenario: 带 Artifact 的正常交付
- **WHEN** ReAct 产生可交付产物并由现有 SummaryAgent 完成选择
- **THEN** 前端仍通过既有后端结果、Live SSE 和 Replay 查看终答及文件，工作记忆只影响下一轮模型上下文
