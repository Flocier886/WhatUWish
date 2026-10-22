# 记忆板块分步升级路线

更新时间：2026-10-21

## 当前继续入口

用户已确认 memory 优化阶段完成并自行处理分支。后续优先级以 `docs/post-memory-development-roadmap.md` 为准：先做 DeepSearch 并发分支的信息处理与 writer 减负，再重点移植新版 master 的新工具。本文的 ReAct 收尾讨论保留为独立候选，不代表下一阶段必须先做。以下提交状态保留为当时记录，新窗口应核对实际 Git 状态。

四步路线已推进至第四步：主流程稳定消息入口、新工作记忆与压缩、逐条先持久化再追加、旧会话查询均已有实现；Skill 后台复盘已完成代码、上轮 57 项定向离线测试，以及本轮真实数据库部署和模型新建/更新/无变更闭环；本轮三类共 12 项测试通过，用户已批准提交当前阶段。

- 工作记忆与压缩：`docs/react-working-memory-stage-handoff.md`。
- 逐条持久化和 Ledger 边界：`docs/react-working-memory-incremental-handoff.md`。
- 较老记忆查询：`docs/working-memory-session-search-handoff.md`。
- 当前 Skill 复盘阶段：`docs/memory-skill-review-handoff.md`、OpenSpec `add-memory-skill-review`，真实服务层闭环与隔离验证已有证据；本次按用户指令仅提交当前分支，推送、合并和归档等待另行指令。

下文第一步的验证数字及限制保留为当时历史证据；当前状态以以上对应阶段交接为准。

## 目标与参考

本项目是本地单用户的 `ai-agent-station-study`。参考项目以完整新版
`D:/JavaStudy/ai-agent-master-02/ai-agent-master` 为准；同级 `ai-agent-master` 混有新旧文件，不能作为版本依据。
本轮借鉴新版 master 的工作记忆、压缩、历史查询和 Skill 复盘流程，允许直接沿用合适的核心思路与细节。
实现优先简单、可读、接近参考流程；不为每条记忆增加复杂的检查点或双写状态机。

当前不实现依赖用户身份和跨会话归属的稳定偏好/事实记忆。现有 Ledger 仍记录运行事实，Artifact
仍保存可复用产物；工作记忆是模型继续对话的上下文投影，不替代这两者。当前工作记忆逐条先写数据库、
再追加运行时上下文，成功收口完成轮次状态；运行中触发压缩时同步数据库投影和本轮上下文，不再依赖成功结束后批量写入。

## 四步顺序

| 步骤 | 范围与交付 | 参考与本项目对接点 | 完成条件 |
| --- | --- | --- | --- |
| 1. 主流程消息入口 | 统一稳定 SYSTEM；Ledger 历史、当前用户输入、assistant/tool 过程作为独立消息进入主 ReAct；清除首步/后续步动态 SYSTEM 模板 | master `BaseAgent` 的稳定 SYSTEM 与消息续接；本项目 `ReactAgentWorkflowExecuteStrategy`、`ReActAgent`、`ReactorConfig`、`DomainMessageConverter` | 同一 Run 各次模型调用的 SYSTEM 一致；后续调用保留真实 tool call 与 TOOL observation；历史不进入 SYSTEM、不重复注入任务；现有 Ledger/SSE 合同不变 |
| 2. 新工作记忆与压缩 | 独立 session/turn/message 存储；启动时加载可用记忆，空时从 Ledger 过渡；消息逐条先持久化再追加；达到阈值时运行中压缩并同步库和上下文 | master `SessionWorkingMemoryServiceImpl`、`SessionContextCompactionServiceImpl`、`ReactTurnCloseSupport`；持久化时机按本项目需求适配 | 跨 Run 续接、重启重载、压缩后继续执行均能验证；压缩旧消息保留供查询；不把失败轮次伪装为成功记忆 |
| 3. 较老记忆查询 | 优先采用 master 的 `session_search` 思路，直接查询工作记忆中的旧消息，支持发现、定位和读取；单用户版简化 owner/userId | master `WorkingMemorySessionSearchService`、`SessionSearchTool`；本项目 `DefaultToolCollectionFactory` 与 tool observation | 压缩前的旧消息可被工具找到并按位置读回；模型能看到可用于下一步的结果；无需先建设向量索引 |
| 4. 记忆 Skill 沉淀 | 成功任务达到触发条件后后台复盘，把可复用流程写为 `SKILL.md`，刷新 Skill Registry | master 的成功轮次复盘/fork；本项目 `skill_tool` 系列与 `DefaultSkillRegistry.refresh()` | 生成/更新的 Skill 可被后续运行发现和使用；去掉 master 对偏好存储及 owner 的硬依赖；失败复盘不影响主 Run |

每一步单独规划、开发和验收。后续阶段的具体表结构、阈值、工具参数和复盘提示词应在该阶段
对照新版 master 的当前代码确定，不把本路线中的概述当成已定实现。

## 后续 ReAct 主流程收口（待商讨）

完整新版 master 的 ReAct 主链路为 `Prepare -> Run -> Close`：Run 执行 Think/Act 循环，
`ReactFinalAnswerResolver` 从无 tool calls 的 assistant 消息取得终答；Close 负责交付、结束 Ledger、
保存本轮工作记忆增量，并在适用时触发长期记忆同步和后台复盘。它的 ReAct 主链路不再调用独立
`SummaryAgent`。参考 `service/execute/react/step/{PrepareAgentContextNode,RunReactLoopNode,CloseTurnNode}`、
`runtime/agent/ReactFinalAnswerResolver` 和 `service/execute/support/ReactTurnCloseSupport`。

本项目当前为 `ReActAgent -> SummaryAgent -> ReactWorkflowFinishNode`。ReAct 已生成一份结果，
SummaryAgent 又读取本轮消息、轨迹和工具观察生成一份高度相似的终答；它同时负责解析交付 Artifact
选择，结果进入 `fileList/artifactRefs` 等既有交付合同。ReAct、SummaryAgent 和 FinishNode 均有结果输出
动作。当前工作记忆和复盘快照只保留 SummaryAgent 前的 ReAct 消息，已避免把后置摘要重复存入工作记忆。
主流程的重复生成与多处结果输出仍需后续单独讨论收口。

候选方向是借鉴 master 让 ReAct 直接生成唯一终答，再以非生成式的收口逻辑完成终答校验、Artifact
选择、一次最终结果输出、Ledger 结束和工作记忆写入。此处不能只删除 `summaryAgent.run()`：必须迁移
SummaryAgent 当前承担的 Artifact 交付职责，并核对 Live SSE、History Replay、前端文件卡片与软删除降级
所依赖的现有合同。master 的 `$$$` 文件点名与前端映射协议和本项目的 Artifact Registry/交付协议不同，
借鉴其职责划分时应保留本项目已有的后端权威投影。终答与文件选择具体如何迁移、失败/步数耗尽时如何收口，
均待后续独立设计讨论和真实验收，不视为已批准的实现方案，也不是本轮 Skill 复盘的前置改造。

新版 master 的子 Agent 通过主 Agent 可见的 `Agent` 工具派发，内部运行隔离的 `ReactImplAgent`；
它可以独立于 Plan-Execute 使用，也不是本轮四步记忆升级的前提。若未来引入，需要单独设计子上下文
与工具隔离、父子 Ledger/Artifact 关联、取消和结果回传，不能只注册一个工具类。

## 第一步现状与边界

第一步改造前，`ReactAgentWorkflowExecuteStrategy` 先通过 `MemoryFacade.buildMemoryPrompt()` 取得 Ledger 历史文本；
`ReActAgent` 把 task/query/step/history/last observation 和运行内 memory 拼成单条 SYSTEM，每次重新生成。
`AgentContext.memory` 已保存 `LlmMessage`；`DomainMessageConverter` 已支持 SYSTEM、USER、ASSISTANT、
TOOL 及 toolCallId 关联。第一步复用这些能力，不建立新数据库表、不修改 Ledger 提取和预算策略，
也不提前引入压缩服务。现有历史文本暂作为独立的历史上下文消息，第二步再由工作记忆消息取代。

第一步的 OpenSpec 变更为 `prepare-react-working-memory-messages`。

## 第一步历史交接状态（后续进展见文首）

### 已验证的完成事实

- 第一步已完成代码实现：主 ReAct 同一 Run 复用稳定 SYSTEM；旧 Ledger 历史作为独立 USER 历史上下文消息，当前任务及 assistant/tool 交互按原生消息续接；开发与测试配置已删除后续步动态模板。
- 用户复核后已补强稳定 SYSTEM：参照新版 master 保留工具使用、独立工具并行、失败处理、停止条件和交付规则；尚未实现的长期偏好、`session_search` 与自动 Skill 沉淀规则未提前注入。`task` 与 `query` 不同时作为同一条 USER 消息完整提供，相同时仅提供一次原文。
- 定向离线 Maven reactor 测试通过：`ReActAgentMessageContextTest`、`DomainMessageConverterTest`、`ReActAgentToolBatchConcurrencyTest` 共 7 项，0 失败、0 错误。八模块编译与测试命令成功退出；本次显式使用 `-DskipTests=false`，避免应用模块的默认跳测配置。
- `openspec validate prepare-react-working-memory-messages --strict` 通过，`git diff --check` 无格式问题。这些是代码与定向测试事实，不代表用户已完成最终验收。

### 本阶段尚未完成及完成条件

- 第一步仍待用户代码审核；真实外部模型和完整前端工作台运行尚未在本次验证。需要这类验收时，应检查多步工具调用的实际模型表现、最终摘要与 History Replay 是否维持原有行为。模型不再直接看见数值形式的 `current_step/max_step`，这一差异也应在真实多步任务中观察。
- 当时第二至四步均未开发；这一历史状态已由文首后续阶段交接更新，不能继续作为当前待办。

### 发现但不属于本阶段的问题

- 稳定偏好/事实记忆需要清晰的用户身份和作用域，当前本地单用户阶段暂缓。
- 当时待定的压缩、查询和复盘参数现已在各自阶段核对 master 并确定，具体以对应交接和配置为准。
- ReAct 后置 SummaryAgent 的终答重复、Artifact 选择和多处结果输出需要在后续主流程收口时一起设计；详见上文“后续 ReAct 主流程收口”。当前第一步没有删除 SummaryAgent，也没有调整交付合同。

### 已修复且不应重复挂账的中间故障

- 新测试首次执行因测试夹具未设置 `reactModelName`，在 `AgentContext` 写入空属性时失败；补齐测试模型别名后复跑通过。该夹具问题已修复，不是生产代码故障。
