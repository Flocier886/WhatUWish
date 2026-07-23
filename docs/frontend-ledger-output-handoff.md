# 前端与运行输出开发交接

## 当前阶段目标

下一版本开发 Agent 的前端交互、运行输出同步和历史数据展示。目标是让用户能够发起任务、看到有意义的执行过程、查看最终结果，并按 session / run 回看已经持久化的事实。

本阶段不是重做 `ledger`、`memory` 或 `artifact` 的底层模型。已有运行时已经形成事实记录、跨 Run memory 和 artifact 发现/读取闭环；前端应消费这些正式能力，而不是另建一套平行日志或文件索引。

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

## 开发方法与验收

- 新窗口开始时先阅读本文件、根目录 `AGENTS.md`，再审计现有 Controller / application strategy / domain read service 的真实链路。
- 先通过 OpenSpec 建立“前端与运行输出”变更，再实现 API、SSE、前端页面和测试；不要在 ledger 已完成的变更中继续堆叠前端任务。
- UI 显示内容必须来自结构化 DTO / 事件。日志只能用于诊断，不能作为业务协议。
- 至少验证一次真实 ReAct：前端可见执行状态、工具 observation、artifact 引用、最终结果；随后可从同一 session 的历史中回放该 Run。
- 任何新增的运行事件必须有稳定事件类型、runId、sessionId、requestId 和必要的顺序信息，避免前端靠时间字符串排序。
