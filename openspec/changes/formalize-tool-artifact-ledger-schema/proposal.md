# 正式化 Tool 与 Artifact Ledger 表结构对接

## 概述

当前项目已经完成了 artifact 语义收紧：普通 LLM 响应摘要留在 `llm_invocation_ledger`，普通 Tool observation / summary / structuredOutput 留在 `tool_invocation_ledger`，只有可复用、可寻址、可追踪的运行时产物才进入 `artifact_ledger`。

下一步要补齐 artifact 运行时链路之前，需要先让表结构和代码模型具备稳定的归属关系。当前 `ToolInvokeRequest`、`ToolExecutionResult`、ReAct 链路、Skill/Python 工具链路中已经存在 `toolCallId`，但 `tool_invocation_ledger` 没有把它作为一等字段落库；`artifact_ledger` 也还缺少 `toolInvocationId`、`toolCallId`、产物角色、可见性、文件名、存储 key、预览/下载地址、hash、metadata 等字段。

这会导致后续 artifact runtime 即使能写入产物，也只能把关键关系塞进 `sourceId` 或 `ext_json`，不利于按某次工具调用查询产物、运行回放、前端展示、下载预览和后续 memory 提取。

本次变更目标是先完成 `tool_invocation_ledger` 与 `artifact_ledger` 的表结构正式化，以及领域实体、PO、Mapper、Repository、记录服务、查询服务的代码层对接。完整 artifact registry、文件存储、Python/skill generatedArtifacts 自动注册等运行时链路不在本次完成。

## 背景与问题

### 1. Tool invocation 缺少稳定 toolCallId 列

当前运行时已经有 `toolCallId`：

- ReAct 根据模型 tool call id 构造工具请求。
- `ToolInvokeRequest` 持有 `toolCallId`。
- `ToolExecutionResult` 持有 `toolCallId`。
- `LedgerRecordingService.recordToolCall(...)` 读取 `toolCallId` 并把它用于幂等键。

但 `tool_invocation_ledger` 实体、PO、Mapper 中没有 `tool_call_id` 字段。这样后续 artifact 想绑定到“某一次模型要求的工具调用”时，只能依赖幂等键或 `ext_json`，查询能力不够正式。

参考隔壁 `D:\JavaStudy\ai-agent-master`，Tool invocation 把 `toolCallId` 作为一等字段，并以此和 tool artifact binding 关联。这个设计点应吸收进本项目。

### 2. Artifact ledger 字段偏通用，不够支撑正式产物索引

当前 `artifact_ledger` 主要字段是：

- `artifact_id`
- `run_id / session_id / request_id / trace_id`
- `source_type / source_id`
- `artifact_type / artifact_name`
- `storage_type / storage_ref`
- `content_summary / mime_type / size`
- `idempotency_key / ext_json`

这些字段能表达“有一个可复用对象”，但不能清楚表达：

- 它来自哪一次 tool invocation。
- 它对应哪个模型 tool call id。
- 它是输入产物还是输出产物。
- 它对用户可见还是内部中间产物。
- 它的文件名、稳定 storage key、下载地址、预览地址分别是什么。
- 它的 hash 和 metadata 是否可用于去重、校验和展示。
- 它是否已被软删除或归档。

如果不先补齐结构，后续 artifact runtime 会把核心字段继续塞进 `ext_json`，这与“正式化 ledger / artifact 职责”的方向冲突。

### 3. 本次应控制范围，避免提前实现完整 runtime

用户后续计划单独补全 artifact 运行时链路，因此本次不应提前做大：

- 不实现 ToolArtifactRegistry。
- 不把 Python artifacts / skill generatedArtifacts 自动写入 artifact ledger。
- 不实现文件存储、下载、预览、read-back。
- 不改变 artifact 准入语义，不恢复伪 artifact 自动写入。

本次只做“结构准备”和“代码模型可承接”，让下一轮 runtime 开发可以直接写入正式字段。

## 目标

- 为 `tool_invocation_ledger` 增加 `tool_call_id`，并在实体、PO、Mapper、Repository、记录服务中贯通。
- 为 `artifact_ledger` 增加 master-style artifact 所需核心字段：
  - `tool_invocation_id`
  - `tool_call_id`
  - `artifact_role`
  - `visibility`
  - `source_name`
  - `file_name`
  - `storage_key`
  - `download_url`
  - `preview_url`
  - `file_size`
  - `file_hash`
  - `metadata_json`
  - `deleted`
  - `deleted_at`
- 保留旧字段兼容能力，不破坏已有 `artifactName/storageRef/size/ext` 使用方。
- 在 `recordArtifact(...)` 准入逻辑中识别新字段，允许 `storageKey/downloadUrl/previewUrl/storageRef` 任一稳定引用作为 artifact 地址。
- 增加查询能力，支持后续按 `toolInvocationId`、`runId + toolCallId`、`requestId + toolCallId` 查询 artifact。
- 更新测试，验证新字段能正确落入实体和查询视图，同时普通 LLM/Tool 仍不会自动生成 artifact。

## 非目标

- 本次不实现 artifact runtime registry 或 collector。
- 本次不自动把 `ToolExecutionResult.artifactRefs` 转成 `artifact_ledger` 行。
- 本次不实现 Python artifact、skill generatedArtifacts、用户上传、文件写出、脚本输出的完整写入流程。
- 本次不调整 `llm_invocation_ledger`、`session_ledger`、`run_ledger` 表结构。
- 本次不实现 replay projector、前端 artifact 页面、下载预览接口。
- 本次不迁移历史数据中的旧伪 artifact，只保留兼容读取和测试保护。
- 本次不把完整大文件内容写进数据库表。

## 变更范围

- 领域层：
  - `ToolInvocationLedgerEntity`
  - `ArtifactLedgerEntity`
  - ledger repository 接口
  - `LedgerRecordingService`
  - `LedgerQueryService` / `LedgerFactService` 必要投影

- 基础设施层：
  - `ToolInvocationLedgerPO`
  - `ArtifactLedgerPO`
  - MySQL Repository adapter
  - MyBatis Mapper XML

- 数据库结构：
  - 增加 schema upgrade SQL 或项目约定位置下的 DDL 说明。
  - 如果当前项目没有正式 migration 框架，则新增独立 ledger schema upgrade SQL 文档，供后续环境执行。

- 测试：
  - 单元测试覆盖 toolCallId 落库。
  - 单元测试覆盖 artifact 新字段写入和查询。
  - 回归测试覆盖 artifact 语义收紧不被破坏。

## 预期结果

完成后，后续 artifact runtime 可以按如下关系写入：

```text
tool_invocation_ledger
  tool_invocation_id = TINV-001
  tool_call_id       = call_xxx
  tool_name          = skill_script_runner

artifact_ledger
  artifact_id        = ART-001
  tool_invocation_id = TINV-001
  tool_call_id       = call_xxx
  artifact_role      = output
  visibility         = visible
  source_type        = skill_generated_artifact
  source_name        = skill_script_runner
  file_name          = summary.md
  storage_key        = artifacts/run-001/summary.md
  download_url       = ...
  preview_url        = ...
```

这会让运行回放、前端展示、artifact read-back、memory 提取可以依赖明确字段，而不是解析 `ext_json` 或猜测 `source_id`。

## 为什么现在做

artifact 语义已经收紧，如果马上开发运行时链路而不先补表结构，新的 runtime 很容易把正式关系继续写进 `ext_json`。那样短期能跑，长期会把查询、回放、展示、记忆提取都变成解析扩展字段的隐性协议。

先做这一步，属于低复杂度但高收益的地基整理：不改变主运行时行为，只把后续要写的“真实 artifact”留出正式承载位置。
