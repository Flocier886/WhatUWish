# ReAct 工作记忆与运行中压缩阶段交接

更新时间：2026-10-17。OpenSpec 变更：`add-react-session-working-memory`。参考基线为完整新版 `D:/JavaStudy/ai-agent-master-02/ai-agent-master`，不是混合版本 `ai-agent-master`。本阶段只处理本地单用户主 ReAct 工作记忆；稳定偏好、旧记忆查询和 Skill 沉淀分别属于后续阶段。

## 已验证的完成事实

- 参照 master 的 turn/message/compaction 三表新增独立工作记忆存储，适配本项目字符串 `runId`。DDL 为 `docs/sql/react-working-memory.sql`，已在本地开发库 `ai-agent-station` 执行。MySQL Repository 的成功 turn 追加、压缩投影替换和旧 READY 失效位于本地事务内；MySQL 集成测试验证了幂等、重载和写入失败时回滚。
- 三张表的表用途和全部 54 个字段已补齐中文数据库注释。新库使用带注释的 `docs/sql/react-working-memory.sql`；此前已建表的开发库已执行 `docs/sql/react-working-memory-comments.sql`，并通过 `information_schema` 核对 3/3 张表及 54/54 个字段均有注释。新增工作记忆对象、存储端口和压缩/主流程关键方法也已补中文职责说明。
- 主 ReAct 启动优先预装 READY 原生消息，无投影时以有预算的 Ledger 历史构造一次性过渡消息。当前 USER 只追加一次；进入 SummaryAgent 前冻结 ReAct 消息快照，正常收口只写新增后缀。SummaryAgent 仍负责原有结果和 Artifact 选择，不把第二份终答写入工作记忆。
- 每次 ReAct 模型决策前估算 SYSTEM、工具定义和消息预算。先微压缩旧 TOOL 正文，再按工具调用组切分并用摘要模型压缩；保留最新用户任务，支持已有摘要迭代、暂时性错误本地降级与认证/配额错误保持原消息。有效压缩即时替换数据库 READY 投影；数据库替换失败时保持本轮原消息，避免后续只保存终答而断链。审计记录压缩前后统计和受限快照。
- 开发环境 `default-chat`、短期记忆摘要及 RAG query rewriter 的上游模型已统一调整为用户指定的 `gpt-6-sol`；真实 ReAct 与工作记忆摘要已验证，后两者的单独业务调用不属于本阶段验收。工作记忆开关、窗口、阈值、近期工具保留与摘要超时在 `application-dev.yml` 显式配置。
- 定向测试 `ReactWorkingMemoryStrategyTest`、`SessionWorkingMemoryTest`、`SessionWorkingMemoryMysqlTest`、`ReActAgentMessageContextTest` 共 16 项通过。前两者的 mock 仅用于故障注入和流程边界测试，运行时实现使用真实 MySQL/LLM。
- 真实 `ReactWorkflowLiveTest` 通过，包含模型工具调用、SummaryAgent 与 Ledger 终态。新增 `ReactWorkingMemoryLiveTest` 以随机 session 完成两轮真实 ReAct：第二轮加载首轮原生消息，模型正确回答上一轮任务；同测试还通过真实 `gpt-6-sol` 摘要调用验证压缩、最新任务保留及 MySQL READY 替换。应用进程退出后，独立 MySQL 客户端确认双轮 session 有 2 个 READY turn、4 条消息，压缩 session 有 1 个 READY 和 1 个 INVALID turn。
- 当前代码重新离线打包后，以 `dev` profile 启动于本机 `8091`。真实 HTTP 冒烟 Run `1ccfcf39-f1c7-4ca1-a307-8fb5ef31993c` 的 Live SSE 返回 `RUN_STARTED`、`RUN_STATUS`、`LLM_RESPONSE`、`RUN_COMPLETED`，同一 Run 的 History Replay 返回 `COMPLETED`。该样本没有工具调用或 Artifact，不能替代下述完整回归。
- `openspec validate add-react-session-working-memory --strict` 与 `git diff --check` 已通过。上述事实不等于用户已完成代码审核或产品验收，未提交、推送或归档。

## 本阶段尚未完成及完成条件

- OpenSpec 任务 4.3 中的长工具轨迹在实际 ReAct 运行中触发压缩后续行、带 Artifact 的 Live SSE/History Replay 回归尚无完整验收证据。完成条件是用真实工具与模型制造超过配置阈值的多步轨迹，确认压缩后下一步仍能执行并保留 TOOL 配对，同时从既有前端/API 验证 Artifact、Live 和 Replay 合同。已有真实工作流测试包含工具调用，但未在该次运行触发压缩；已有真实压缩测试直接调用压缩服务，未覆盖同一次 ReAct 的后续工具步骤；本次 HTTP 冒烟只覆盖无工具 Run 的 Live/Replay。
- 用户仍需审核本阶段代码与上述验收证据。本阶段代码未提交、推送或归档。默认 `context-window-tokens=100000` 是本地估算，正式使用前应按实际模型上下文窗口校准。

## 执行中发现但不属于本阶段的问题

- 旧记忆检索 `session_search`、稳定用户偏好、成功任务 Skill 复盘均在后续独立阶段。主流程移除 SummaryAgent、统一终答/交付和子 Agent 也不属于此阶段。
- 同一 session 并发 Run 的严格顺序尚未做产品级验收。当前数据库唯一约束阻止重复 request 和 turn 序号，但并发冲突可能让其中一次记忆写入失败；本地单用户不自动保证请求串行。
- 工作记忆只记录主 ReAct 的模型上下文投影；Ledger 仍是运行事实权威，Artifact 仍是可寻址产物。前端不得读取工作记忆表或 Artifact 存储引用。

## 已修复且不应重复挂账的中间故障

- 投影恢复新加 `originMessageKey` 后，旧测试直接比较整个 `LlmMessage` 失败；改为逐项核对角色、正文、toolCalls、toolCallId 与来源键。空来源键恢复也已兼容。
- 早期旧消息裁剪可能拆散工具调用组或删掉最新任务，现按完整调用组裁剪并清洗孤立 TOOL；小字符预算的序列化越界和负数近期工具保留配置也已修正。
- MySQL 集成测试初次因事务 JDK 代理按具体类注入失败，改为 Repository Port 注入后通过；策略测试重设 Mockito 桩时的夹具错误也已修复。
- 首次真实工作流尝试先被未启动的 Redis 阻断；用户启动服务后进入模型调用，但旧 `gpt-5.5` 返回上游 `503 model_not_found`。改为用户指定的 `gpt-6-sol` 后，真实工作流和双轮/压缩验收通过。这些是环境与上游配置问题，不是当前工作记忆逻辑故障。
