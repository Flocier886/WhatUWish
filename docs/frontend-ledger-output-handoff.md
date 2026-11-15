# 前端与运行输出开发交接

> Artifact Runtime 已于 2026-08-05 收口：前端只消费受控 Runtime Event / Replay DTO。Artifact 的本地 `storageKey`、`storageRef` 与正文不属于前端协议；下载、预览、授权和文件 Renderer 待后续文件服务版本实现。

## 当前阶段目标

下一版本开发 Agent 的前端交互、运行输出同步和历史数据展示。目标是让用户能够发起任务、看到有意义的执行过程、查看最终结果，并按 session / run 回看已经持久化的事实。

本阶段不是重做 `ledger`、`memory` 或 `artifact` 的底层模型。已有运行时已经形成事实记录、跨 Run memory 和 artifact 发现/读取闭环；前端应消费这些正式能力，而不是另建一套平行日志或文件索引。

## 本阶段产品主线（2026-07-27）

本阶段的产品主线正式确定为“Agent 任务交付工作台”上的首个垂直能力：**调研与报告交付助手**。

它的目标不是提供一个泛化聊天框，也不是为演示而堆叠搜索、抓取或文件工具；用户应当能够提交一个有范围的调研任务，看到可信的执行过程和来源处理，并获得可追溯、可复用的报告产物。后续“数据分析交付助手”将复用同一任务交付、运行输出、artifact 和历史回放底座，但作为下一条垂直能力单独规划。

调研与报告交付助手必须遵守本文件的所有运行时边界，并优先完成以下闭环：

1. 提交调研目标、范围和交付要求，启动一个有稳定 `sessionId`、`runId`、`requestId` 的运行。
2. 在前端展示运行状态、调研步骤、工具 observation、错误、来源处理和最终结论；展示数据必须来自 Runtime Event / Replay DTO，不能解析日志文本。
3. 将调研报告和必要的证据清单登记为真实 artifact，并与来源 Run / tool invocation 关联；普通搜索候选和普通 observation 不能伪装成 artifact。
4. 用户能够从同一 session 的历史中回看一次调研运行，包括其结论、关键过程和 artifact 引用。

当前不因该产品主线提前实现大型知识库、独立图片工作台、可视化 DAG 编排、任意文件预览/下载或长期 RAG。只有当调研交付闭环的真实需求证明其必要时，才在独立版本中扩展这些能力。

## DeepSearch 当前落点（2026-07-29）

本期正式公开的调研能力是 `deep_search_tool`。它在一次 Python 工具调用内完成研究计划、有限多轮检索、来源筛选、安全抓取、可定位证据校验、覆盖复查和带引用的研究型 Markdown 结论，并声明一个 `deep_search_report` artifact。旧 `research_gather_tool` 仅保留为内部证据基础设施，不再暴露给主 Agent。

Python 与 Java 的稳定边界为 `deep_search_result.v1`：Java 通过专属 Rich Tool 调用层、通用 tool ledger 和 artifact collector 保留最终结果；前端只消费 Java 拥有的 Runtime Event / Replay DTO，不按工具名解析任意 Python JSON。阶段 4 已将已提交的 Python 阶段事实投影为版本化 `TOOL_PROGRESS`，Live SSE 与 History Replay 使用相同的稳定事实身份和 presentation 契约。网页全文、完整 prompt、模型原始响应、token、provider 请求和密钥不得进入 observation、SSE 或 Replay。

本期不新建 DeepSearch 专属数据库表，也不实现 Python 内部完整 LLM Ledger。`report_delivery_tool` 的 HTML、PPT、模板化排版和多格式交付同样属于下一期；本期 artifact 是可引用的研究型 Markdown，而不是正式报告交付能力。

## 已有能力与对接入口

开始实现前，先审计以下对象及其实际调用位置，依据真实字段设计前端协议：

- `AutoAgentExecuteResultEntity`：当前运行结果和流式输出的数据模型。
- `AgentContext.resultWriter` 与 `ResponseBodyEmitter`：当前服务端向调用方推送运行结果的机制。
- `ExecutionLedgerReadService` 与 `ExecutionReplayService`：按 session / run 读取事实、构建回放视图的领域服务。
- `LedgerRecordingService`：Run、LLM、tool、artifact 事实写入的边界。前端不得绕过它直接写表。
- `ArtifactLedgerEntity`、`ArtifactRuntimeCollector`、`artifact_read`：产物元信息、发现和按需读取正文的既有约定。

当前 artifact 正文位于本地 artifact storage，`artifact_ledger` 保存的是可追溯索引、存储引用、摘要、来源和关联信息。前端不能直接访问该本地路径；下载、预览和鉴权 API 是后续由后端正式提供的能力。

## 建议首批功能范围

1. 建立 Agent 执行页：提交任务、展示进行中的输出、展示最终回答和完成/失败状态。
2. 建立 session / run 历史页：按会话列出 Run，并能进入单个 Run 的事实回放。
3. 将运行过程按清晰层级展示：Run 状态、ReAct/LLM、tool 调用、observation/错误、artifact 引用和最终结果。
4. 建立后端查询与输出适配层：将领域的 replay/read 模型转换为稳定的前端 DTO；不要让 Controller 或前端拼接底层账本记录。
5. 依据现有 SSE 输出做前端状态同步。若现有输出事件不足，再扩展版本化事件模型，而不是让前端解析日志文本。

## 必须遵守的对接边界

- `ledger` 保存完整运行事实。前端展示可以折叠、分页和预算，但不得以展示裁剪反向影响数据库保存。
- `observation/context` 是 LLM 决策上下文；前端展示不能改变其运行时注入逻辑。
- `artifact` 是可复用、可寻址的真实产物。普通 LLM 文本和普通 tool observation 仍属于 invocation ledger，不应被前端误显示为文件产物。
- LLM 默认只发现 artifact 引用；需要全文时经 `artifact_read` 或后续正式内容读取 API 获取。不得把所有 artifact 正文随 SSE 或回放默认下发。
- 前端通过后端 API / SSE 消费数据，不直接查询数据库、不读取本地 artifact storage 路径。
- Run、LLM、tool、artifact 的关联字段是回放和展示关系的依据，不要根据展示顺序猜测关系。

## 本阶段暂不实现

- OSS / 对象存储迁移。
- artifact 下载 URL、预览 URL、内容鉴权和大文件在线预览。
- 长期用户偏好、项目记忆、向量检索和 RAG 与 Ledger Memory 的融合。
- 为了前端展示而修改 LLM prompt、memory 注入或 artifact 保存语义。

这些事项已记录在 `docs/ledger-long-horizon-evolution.md` 与 `docs/ledger-artifact-follow-up.md`，应在后续独立版本中处理。

## 阶段 4：DeepSearch Runtime Replay 与实时展示（已完成）

`runtime_event_ledger.runtime_event_id` 是每条已提交 Rich Progress 的稳定事实身份。对于
`TOOL_PROGRESS`，Live Runtime Event 顶层 `eventId`、`payload.runtimeEventId` 与 History Replay
中的 ID 必须相同；普通 Run、LLM、Tool Result 和 Artifact 仍保持原有事件身份策略。

History 查询通过 `DeepSearchRuntimeReplayProjector` 重验已持久化的 presentation，而不是透传
`payload_json`。`RuntimeReplayAssembler` 将同一 `toolInvocationId` 的 Progress 按调用内
`sequence_no` 放入对应 `TOOL_RESULT` 前，之后为整个 Run 重新分配连续 sequence；找不到工具终态
的已提交事实仍保留，并将 Replay 标记为 `dataIncomplete`。

前端只按 `presentationKind` 与 `presentationSchemaVersion` 渲染首批六类
`deep_search.*.v1` 数据：搜索结果、选源、抓取、证据、artifact 和完成摘要。未知版本或无效字段
显示“该过程详情暂不可展示”，不得输出原始 JSON。正式 `ARTIFACT_CREATED` 是唯一主要产物卡片；
`deep_search.artifact.v1` 仅表示相关过程状态，并通过相同 `artifactId` 折叠。

Live SSE 在未收到终态时异常断开，`RuntimeProvider` 会读取单 Run History Replay 并原子替换该
Run 已见事件。若 Replay 已终态，运行状态随之结束。2026-11-14 起若仍在执行，则每 2 秒读取一次
权威 Replay，直到终态；页面重载后也按此方式跟踪。该路径是轮询回放，并未重新获得 SSE 实时订阅。
主动取消不触发单次回补；回补失败保留已经展示的事件。

真实开发环境已验证：Live SSE 收到 `TOOL_PROGRESS`；过程事实先写入 MySQL 后发布；History Replay
返回相同稳定 ID 和受控 presentation；研究 artifact 的过程事实与正式 artifact 共享 `artifactId`；
presentation 中不含 `storageKey`、`storageRef` 或网页正文。该验证不意味着已实现 artifact 正文预览、
下载、鉴权，或运行中 SSE 续订。

## 开发方法与验收

- 新窗口开始时先阅读本文件、根目录 `AGENTS.md`，再审计现有 Controller / application strategy / domain read service 的真实链路。
- 先通过 OpenSpec 建立“前端与运行输出”变更，再实现 API、SSE、前端页面和测试；不要在 ledger 已完成的变更中继续堆叠前端任务。
- UI 显示内容必须来自结构化 DTO / 事件。日志只能用于诊断，不能作为业务协议。
- 至少验证一次真实 ReAct：前端可见执行状态、工具 observation、artifact 引用、最终结果；随后可从同一 session 的历史中回放该 Run。
- 任何新增的运行事件必须有稳定事件类型、runId、sessionId、requestId 和必要的顺序信息，避免前端靠时间字符串排序。
