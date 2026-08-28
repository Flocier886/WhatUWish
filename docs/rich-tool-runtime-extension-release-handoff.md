# Rich Tool Runtime Extension Handoff

## 已验证完成事实

- DeepSearch 在自己的跨语言协议边界直接校验不可信的 Artifact JSON，并构造项目内唯一正式模型 `ArtifactRuntimeDescriptor`；不保留字段重复的工具专属 Artifact DTO。
- `ArtifactRuntimeRegistrationService` 统一负责运行中 Artifact 的 Ledger 准入、幂等、Run Registry 绑定，以及由 Artifact 模块拥有的提交后 `ARTIFACT_CREATED` 发布。DeepSearch 不再直接写 `IArtifactLedgerRepository`、手工组装 `ArtifactLedgerEntity` 或直接使用 Artifact Event Mapper/Publisher。
- `ledger/service/rich/RichRuntimeProgressRecordingService` 统一负责 Rich Progress 的上游事件幂等、调用内连续 sequence、事实追加与提交后 `TOOL_PROGRESS` 发布。DeepSearch 保留协议校验、研究阶段、Python execution ID、专属执行状态、presentation 映射和 ReAct observation。
- Rich Replay 已建立独立 Projection/Projector/Registry 合同。DeepSearch Projector 位于 `ledger/service/replay/rich/deepsearch`，仅过滤 `eventType=deep_search_stage`；History Query 和 Runtime Replay Assembler 不再编译依赖 DeepSearch 类型。
- Runtime Event DTO、Artifact metadata/preview/download API 和前端 `presentation.kind + presentationSchemaVersion` 合同没有修改，也没有新增数据库表或迁移。
- 已通过 21 项定向回归，覆盖 Artifact 运行中登记、Rich Progress、DeepSearch、History Query、Runtime Event Session Registry 和 Rich Replay Registry。
- 2026-08-28 已在本地 Java Runtime、Python DeepSearch 服务和用户启动的中间件上完成一次 `quick` 深度真实 ReAct Run：`2d417b6f-6697-4e6c-a6a6-2217511dc248`。Live SSE 收到 12 条连续 `TOOL_PROGRESS`；DeepSearch 正式登记 1 个 `research_evidence_package` Artifact；其成功 `TOOL_RESULT` 保留了可供下一步决策的终态 observation。History Replay 返回 `COMPLETED`，以同一 Run 恢复全部 12 条 Progress、1 条 `ARTIFACT_CREATED` 和 DeepSearch Tool Result，且 Progress 位于对应 Tool Result 前。SSE 客户端在后续 ReAct 总结阶段达到 180 秒客户端上限并断开，但后端 Run 仍正常完成，History 已验证最终事实闭环。

## 未在本期解决

- Report 的 token/delta 文本流、图片生成候选/批次、工作台查询和各自专属执行投影仍由后续独立变更定义。本期不预设其 DTO、表或 API。

## 后续接入约束

- 新 Rich Tool 的稳定阶段走 `RichRuntimeProgressRecordingService`，运行中正式文件走 `ArtifactRuntimeRegistrationService`，回放走 `RichRuntimeReplayProjectorRegistry`；不得自行写 `runtime_event_ledger`、Artifact Ledger 或直接发布通用 Runtime Event。
- 具体工具的协议输入、业务状态、presentation 映射与 LLM observation 仍留在工具业务包；Artifact、Ledger、Event、Replay 代码应归各自板块，避免再形成垂直旁路目录。
- Report 的高频正文 delta 默认不逐条落入 `runtime_event_ledger`；图片候选和工作台需求也应在对应工具变更中单独建模。
