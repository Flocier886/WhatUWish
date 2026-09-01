# 补全 Artifact 运行时链路

## 概述

当前项目已经完成了两层前置整理：

- `artifact_ledger` 的语义已经收紧，只允许真实可复用产物进入，不再保存普通 LLM 响应摘要和普通 Tool observation。
- `tool_invocation_ledger` 与 `artifact_ledger` 已补齐 `toolCallId`、`toolInvocationId`、`storageKey`、`downloadUrl`、`previewUrl`、`fileName`、`visibility` 等正式字段。

下一步需要把运行时链路补上：当 Python 工具、skill script runner、`artifact_save`、`file_write` 或后续用户上传/脚本输出产生可复用文件时，系统应能把这些对象标准化为 artifact runtime record，并在 tool invocation 落账后写入 `artifact_ledger`。同时，工具 observation 仍然只给 LLM 看摘要和引用，不把大文件内容塞入上下文；完整产物由 artifact read-back 或后续专门能力按需读取。

本次变更目标是参考隔壁 `D:\JavaStudy\ai-agent-master` 的运行时 artifact registry / binding 设计，结合本项目已有的 `ToolExecutionResult.artifactRefs`、Python `artifacts`、skill runner `generatedArtifacts` 和 `LedgerRecordingService.recordArtifact(...)`，补齐一条正式、集中、可测试的 artifact runtime 写入链路。

## 背景与问题

### 1. 现在只有引用，没有正式运行时登记

当前工具层已经能返回产物引用：

- Python 工具响应有 `artifacts` 列表。
- `artifact_save` 会返回 `storageRef`、`contentSummary` 和 artifact 对象。
- `skill_script_runner` 会暂存脚本生成文件，并在 `structured.generatedArtifacts` 和 `artifacts` 中返回。
- Java `SkillScriptRunnerTool` 和 `PythonToolAdapter` 会把这些产物提取为 `ToolResultPayload.artifactRefs`。
- `DefaultToolRunner` 会把 `artifactRefs` 放进 `ToolExecutionResult`。
- `LedgerRecordingService.recordToolCall(...)` 会把首个 artifact ref 写入 tool ledger，并把完整 `artifactRefs` 放入 ext。

但这些都还只是“工具调用结果引用”。系统没有统一把这些可复用对象转成 `ArtifactLedgerEntity`，导致 artifact 表虽然已经准备好字段，但真实运行时仍不会自动沉淀产物。

### 2. 不应让每个工具各自写 artifact ledger

如果让 `artifact_save`、`file_write`、`skill_script_runner`、普通 Python tool、未来用户上传等各自调用 `recordArtifact(...)`，会出现几个问题：

- 每个工具都要重复拼 `runId/requestId/traceId/toolCallId/toolInvocationId`。
- tool invocation 的内部生成 ID 不容易传给工具，容易丢失强关联。
- 不同工具会产生不同字段风格，后续查询和回放又要猜。
- 工具层会混入账本持久化责任，破坏工具只负责执行和返回事实的边界。

参考 master，运行时应有一个 per-run/per-request 的 artifact registry 或 collector，统一承担“从工具结果提取产物、标准化、去重、绑定来源、写入 ledger”的工作。

### 3. 工具 observation 与 artifact ledger 不能混用

之前已经确认，ReAct 决策主要依赖 `llmObservation`。因此补 artifact runtime 时不能走两个极端：

- 不能只把产物写库，却不给 LLM 可见的引用摘要，导致模型不知道有产物。
- 也不能把完整文件内容或完整 structuredOutput 粗暴拼进 observation，导致上下文污染和 token 成本失控。

正确做法是：工具 observation 给出简明产物列表、文件名、路径/引用和读取建议；artifact ledger 保存可复用对象索引；完整内容由 `artifact_read` 或后续读取端口按需读取。

## 目标

- 新增 artifact runtime 标准模型，用于表达工具运行时产生的可复用对象。
- 新增集中式 artifact collector/registry，从 `ToolExecutionResult` 的 raw payload、structured output、artifact refs、Python artifacts 中提取真实产物。
- 在 tool invocation ledger 写入后，将与当前 tool call 关联的真实产物写入 `artifact_ledger`。
- 为 Python `artifacts`、skill runner `generatedArtifacts`、`artifact_save`、`file_write` 建立统一字段映射。
- 让 artifact 写入携带 `runId/sessionId/requestId/traceId/toolCallId/toolInvocationId/sourceName/sourceType/fileName/storageRef/storageKey/fileSize/metadataJson` 等字段。
- 保持 artifact 准入规则：普通 LLM/Tool 摘要不进 artifact，legacy pseudo artifact 继续被拒绝。
- 更新 `artifact_read` 或 Java 侧读取约定，使后续可以按 artifact ledger 的稳定引用读取产物。
- 补充测试，覆盖 Python 工具、skill runner、文件写出、幂等去重、tool 归属查询和 memory/replay 不污染。

## 非目标

- 本次不重做完整对象存储、下载服务或前端预览页面。
- 本次不新增复杂的 rich tool output 专用表；本项目现阶段仍以 `tool_invocation_ledger.ext` 和 `structuredOutput` 保留结构化结果。
- 本次不把完整 artifact 文件内容写入 `artifact_ledger`。
- 本次不重构 ReAct 决策算法，不改变 `llmObservation` 优先消费协议。
- 本次不做历史 artifact 数据迁移或清洗。
- 本次不实现完整用户上传 API；只预留用户上传 artifact 入口和字段映射，若项目已有上传入口则接入最小链路。
- 本次不让 Python 工具直接访问 MySQL 或 ledger repository。

## 变更范围

### 领域层

- 新增 artifact runtime record / descriptor / collector 相关对象。
- 扩展 `ToolExecutionResult` 或 `ToolResultPayload`，保留结构化 artifact 元信息，而不只是字符串 refs。
- 调整 `DefaultToolRunner` 与 `LedgerFactService`/`LedgerRecordingService` 的协作，让 tool 记录完成后自动记录真实 artifact。
- 必要时让 `recordToolCall(...)` 返回或暴露 `toolInvocationId`，或提供按 `runId + toolCallId` 查询 tool invocation 后绑定 artifact 的方式。

### Python 工具层

- 标准化 `ToolArtifact` 响应字段，补充 `fileName`、`storageKey`、`downloadUrl`、`previewUrl`、`mimeType`、`fileSize`、`metadata` 等可选字段。
- 让 `artifact_save` 返回更完整的 artifact 元信息。
- 让 `file_write` 在写出可复用文件时返回 artifact 元信息。
- 保持 `artifact_read` 的 LLM observation 包含内容预览，但不把读取动作本身写成新的 artifact。
- 保持 `skill_script_runner` 的 `generatedArtifacts` 可被 Java collector 识别。

### Ledger / 查询 / Memory

- artifact ledger 写入必须通过现有 `LedgerRecordingService.recordArtifact(...)` 准入保护。
- artifact 查询继续过滤 deleted 和 legacy pseudo artifact。
- memory 提取继续只使用真实 artifact 索引，不从 tool 普通 summary 猜产物。

### 测试

- 增加 artifact runtime collector 单元测试。
- 增加 `DefaultToolRunner` 集成式单元测试，验证 tool call 后 artifact ledger 自动写入。
- 增加 Python 工具响应协议测试，验证 `artifact_save/file_write/skill_script_runner` 返回可被 Java 识别的元信息。
- 回归现有 `LedgerArtifactSemanticsTest`、`LedgerFactServiceTest`、`LedgerMemoryExtractorTest`。

## 预期结果

完成后，一次 skill 脚本或 Python 工具产物链路应类似：

```text
ReAct tool call
  -> ToolInvokeRequest(toolCallId=call_xxx)
  -> Python/skill tool returns artifacts/generatedArtifacts
  -> DefaultToolRunner normalizes ToolExecutionResult
  -> LedgerRecordingService records tool_invocation_ledger
  -> ArtifactRuntimeCollector maps real artifacts
  -> LedgerRecordingService.recordArtifact(...)
  -> artifact_ledger rows with toolInvocationId/toolCallId/fileName/storageRef/storageKey/sourceName
```

这条链路会让后续 run view、memory、artifact read-back、前端展示和 replay 都能直接依赖 artifact ledger，而不是解析 tool ext 或 Python raw payload。

## 为什么现在做

前面已经完成了 artifact 语义收紧和表结构对接。现在如果继续不补 runtime，artifact 表虽然“正确”，但真实运行时仍然空转；而如果随手在某个工具里直接写 artifact，又会重新制造职责混乱。

因此这一轮应把“工具产物进入 artifact ledger”的主链路一次性立起来，但仍保持轻量：只做标准化、绑定、写入、查询和测试，不提前做前端和对象存储大工程。
