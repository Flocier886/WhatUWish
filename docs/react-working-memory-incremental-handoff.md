# ReAct 工作记忆逐条持久化阶段交接

对应 OpenSpec：`persist-react-working-memory-incrementally`。本阶段只调整主 ReAct 工作记忆写入时机；用户偏好、旧记忆查询、记忆 Skill 沉淀和 SummaryAgent 主流程改造均不在本阶段。用户已授权本阶段本地提交；代码审核与最终验收、推送和归档仍需分别处理。

## 已验证的完成事实

- 主 ReAct 的 Ledger 冷启动过渡消息、当前 USER、模型 ASSISTANT 和最终 TOOL observation，均通过同一入口先写入 `ai_agent_working_memory_message`，成功后才追加到 `AgentContext.memory`。关闭 `memory.working.enabled` 时继续使用纯内存路径。写入失败向工作流抛出，不继续依赖未提交消息执行后续决策或工具。
- 复用现有 `turn/message/compaction` 三表和中文表字段注释。首条消息创建 BUILDING 段；同段按 `seq_no` 递增；同位置同内容重试幂等、异内容报冲突。既有 `uk_wm_turn_request`、`uk_wm_turn_session_scope_seq` 和 `uk_wm_msg_turn_seq` 已覆盖本阶段的唯一约束，无新增 DDL。
- 新 Run 按轮次顺序读取旧 READY 与以前 Run 的 BUILDING。BUILDING 尾部未配齐 TOOL 结果时，只向模型注入完整前缀，原始行仍保留。并发工具的业务调用仍并行，但 TOOL observation 在主线程按模型发起顺序逐条入库和追加上下文。
- 成功工作流只将活动 BUILDING 段确认为 READY，不再重写整轮消息；失败或步数耗尽保留 BUILDING。重复 `requestId` 在工具执行前被拒绝。SummaryAgent 独立消息不写入主 ReAct 工作记忆。最终结果在记忆确认及 Run 完成事实之后发送。
- 压缩事务同时失效参与当前投影的 READY/BUILDING 段并写入新 READY 投影；成功后下一条消息使用新 BUILDING 段。压缩保存失败时返回原内存与原写入段。MySQL 集成测试覆盖 READY 与 BUILDING 一起失效后的插入异常回滚。
- 定向测试覆盖增量写入、幂等和冲突、旧投影兼容、未完成工具批次截断、压缩续写、并发工具顺序。真实 MySQL 用例 3/3 通过；真实 `gpt-6-sol` ReAct 在会话 `react-workflow-live-278cf3ef-456c-4630-bf9b-8d0f6da569b5` 中成功调用 Python `directory_list`，随后模型终答；测试核对了 ReAct 快照、持久化消息数及 TOOL 调用 ID。两轮真实模型会话、真实摘要压缩，以及同一次真实 ReAct 运行中压缩后继续生成终答的测试均通过；后者核对旧 READY、当前 BUILDING 失效，新段 READY 且可由下一 Run 重新加载。
- 使用当前代码的独立 Java 服务 `8092` 完成 HTTP 验收：会话 `wm-http-488b0f8a-cef9-4b60-bb7d-0be0283008ce`、Run `d7ef0af2-b573-4df6-a1a2-8afcfc6572f0` 的 `directory_list` Live SSE 与 History Replay 均包含工具和完成事件。会话 `wm-artifact-9cd4d718-cc60-445c-b0ef-9b28c2e51e3d`、Run `bffb7e8b-2b1a-48de-a907-087a50afb41f` 的 Replay 包含 `TOOL_RESULT`、`ARTIFACT_CREATED` 和 Artifact ID `4fe92329e013485eb25e1c7040eed17c`。这些 HTTP 验收与压缩续写测试是分别执行的，并非同一 Run 同时触发工具、Artifact 和压缩。
- 最近的定向回归报告：`IncrementalWorkingMemoryTest` 2/2、`ReactWorkingMemoryStrategyTest` 4/4、`SessionWorkingMemoryMysqlTest` 3/3、`ReactWorkingMemoryLiveTest` 3/3、`ReActAgentToolBatchConcurrencyTest` 2/2、`ReactWorkflowLiveTest` 1/1，共 15/15 通过。最终 `openspec validate persist-react-working-memory-incrementally --strict` 与 `git diff --check` 均通过；后者仅输出 Git 的 LF/CRLF 换行提示。

## 与 Ledger 持久化边界的区别

- Ledger 按事实产生位置接入：`ReactAgentWorkflowExecuteStrategy` 记录 Run 开始/结束，`ToolAskExecutor` 记录模型调用，`DefaultToolRunner` 记录普通工具调用和 Artifact；Rich Tool 另有自身的过程事实入口。它们经 `LedgerFactService` 调用 `LedgerRecordingService` 入库，成功后才发布对应 Runtime Event。因此 Ledger 的“先持久化再展示”指同一事实的入库与事件发布顺序，不需要把所有写入集中到 `ReActAgent`。
- 工作记忆保存模型下次可见的消息投影。USER、ASSISTANT 和最终 TOOL observation 在 `ReActAgent` 中组装，因此由这里的 `appendPersisted()` 先写 `memory_message`，成功后才 `context.appendMemory()`；并发工具完成后仍按模型发起顺序在主线程逐条追加。正常收口只确认活动 BUILDING 段；压缩成功后从新段续写。相较参考项目的普通轮次结束时统一保存，变化主要是写入时机及为中断恢复配套的段状态处理，原有消息结构和压缩算法继续沿用。
- 两种保证各自成立，但没有跨 Ledger、工作记忆和 SSE 的统一事务：模型调用完成时的 LLM_RESPONSE、工具执行中的 TOOL_RESULT/Rich Tool 事件可以先于相应 ASSISTANT/TOOL 工作记忆消息发布。当前保证工作记忆消息先于 ReAct 后续模型决策、ReAct 自身的 step/tool/complete 事件和最终结果使用；前端仍从 Runtime Event/Replay 获取运行过程，不读取工作记忆表。

## 阶段内未完成与验收条件

- 等待用户代码审核和最终阶段验收。若审核要求同一 HTTP Run 同时触发压缩、工具和 Artifact，需补做该组合验收；目前每条能力有独立真实证据，不将其合称为单次全链路验证。本阶段仅按用户明确指令进行本地提交，不推送或归档。
- 2026-10-17 打包时，本机已有 `8091` 进程占用默认 app jar，Spring Boot repackage 重命名失败；未中断该进程。独立命名的 `target/ai-agent-station-study-app-memory-test.jar` 已成功打包并用于 `8092` HTTP 验收，临时 POM 改动已恢复。默认 `target/ai-agent-station-study-app.jar` 当前只是普通 jar；将来重启默认路径前，应在占用释放后重新打包。

## 阶段外问题

- `ToolAskExecutor.recordToolAsk()` 可在 ReAct 追加 ASSISTANT 之前发布 LLM_RESPONSE；工具执行器也可在 TOOL 消息提交之前发布 Ledger/Rich Tool 过程事实。当前顺序保证针对后续 ReAct 决策、ReAct 自身事件和最终结果，不覆盖这些独立事实事件。前端仍只读取 Runtime Event/Replay，不直接读取工作记忆表。若要求所有过程事件都晚于工作记忆提交，应另立时序变更。
- Artifact 运行 `bffb7e8b-2b1a-48de-a907-087a50afb41f` 的 Live `RUN_COMPLETED` 中 `artifactIds=[]`，同一 Run 的 Replay `RUN_COMPLETED` 则包含 `4fe92329e013485eb25e1c7040eed17c`。工具结果与 Artifact 创建事件已存在；该 Live/Replay 完成事件投影差异需独立排查，不能宣称二者完全一致。
- 本阶段不提供同一 Run 自动断点续执行，也不自动重放工具副作用。多个并发 Run 写同一 session 的竞争仍由现有唯一约束和事务显式暴露，没有引入跨 Run 串行调度。

## 已修复的中间故障

- 真实工作流测试原先固定 `requestId`，新增重复请求保护后会因旧测试数据而误失败；现改为每次唯一请求。
- 首次 Maven 命令未显式设置 `skipTests=false`，仅完成编译而跳过测试；随后已显式启用测试并通过。
- 首次真实工具测试时本机 Python `18081` 未启动，工具 observation 为连接失败。启动现有 Python 服务后重跑，`directory_list` 成功并被下一轮模型消费；独立 HTTP 验收结束后停止该临时服务。

## 后续继续入口

先阅读本文件和 OpenSpec `tasks.md`，核对未完成验收后继续。不要把本阶段的逐条持久化写入重新改回工作流末尾批量保存，也不要把压缩审计或 Ledger 事实当作模型工作记忆直接注入。
