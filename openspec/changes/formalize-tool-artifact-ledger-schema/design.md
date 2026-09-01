# Tool 与 Artifact Ledger 表结构正式化设计

## 1. 当前状态

当前项目 ledger 已拆分为：

- `session_ledger`
- `run_ledger`
- `llm_invocation_ledger`
- `tool_invocation_ledger`
- `artifact_ledger`

上一轮已完成 artifact 语义收紧，普通 LLM/Tool 摘要不再自动进入 artifact。现在剩下的问题是：`tool_invocation_ledger` 和 `artifact_ledger` 的结构还没有完全承接“真实产物归属”。

### 1.1 Tool invocation 当前字段

当前 `ToolInvocationLedgerEntity` 已包含：

- `toolInvocationId`
- `runId / sessionId / requestId / traceId`
- `stepNo`
- `toolName / toolType / toolVersion`
- `requestSummary / responseSummary`
- `latencyMs`
- `status / errorCode / errorMessage`
- `artifactRef`
- `idempotencyKey`
- `ext`

缺口：没有 `toolCallId` 一等字段。

### 1.2 Artifact 当前字段

当前 `ArtifactLedgerEntity` 已包含：

- `artifactId`
- `runId / sessionId / requestId / traceId`
- `sourceType / sourceId`
- `artifactType / artifactName`
- `storageType / storageRef`
- `contentSummary`
- `mimeType`
- `size`
- `idempotencyKey`
- `ext`

缺口：缺少与工具调用、文件归属、可见性、预览下载和软删除相关的一等字段。

## 2. 参考 master 的设计取向

隔壁 master 的核心思路不是“artifact 保存所有 tool 结果”，而是：

```text
Tool invocation 记录工具调用事实
  - toolCallId
  - toolName
  - input
  - llmObservation
  - structuredOutput
  - status/error

Artifact ledger 记录工具调用产生或用户引入的可复用文件/对象
  - toolInvocationId
  - toolCallId
  - artifactRole
  - visibility
  - fileName
  - storageKey / downloadUrl / previewUrl
```

本项目应吸收这个职责模型，但不机械复制全部实现。当前阶段只补齐后续 runtime 必须依赖的结构。

## 3. 表结构设计

### 3.1 tool_invocation_ledger 新增字段

建议新增：

| 字段 | 类型建议 | 是否必须 | 说明 |
| --- | --- | --- | --- |
| `tool_call_id` | varchar(128) | 否 | 模型 tool call id 或运行时工具调用 id，用于关联 artifact 和回放。 |

暂不新增但后续可考虑：

| 字段 | 说明 |
| --- | --- |
| `llm_invocation_id` | 关联触发本次工具调用的 LLM invocation。需要先明确 LLM tool ask 预登记流程后再加。 |
| `dispatch_index` | 同一轮多个 tool call 的原始分发顺序。当前项目串行 ReAct 可先不加。 |
| `tool_provider` | local / mcp / skill / python 等 provider。如果现有 `toolType` 能覆盖，先不重复。 |
| `llm_observation` | 目前已在 `responseSummary` 和 `ext.llmObservation` 中保留，先不提列。 |
| `structured_output_json` | 目前已在 `ext.structuredOutput` 保留，先不提列。 |

### 3.2 artifact_ledger 新增字段

建议新增：

| 字段 | 类型建议 | 是否必须 | 说明 |
| --- | --- | --- | --- |
| `tool_invocation_id` | varchar(64) | 否 | 产物来源工具调用记录 ID。用户上传等非工具产物可为空。 |
| `tool_call_id` | varchar(128) | 否 | 模型 tool call id，支持按 run/request + toolCallId 查询产物。 |
| `artifact_role` | varchar(32) | 否 | `input` / `output` / `intermediate`。默认 `output`。 |
| `visibility` | varchar(32) | 否 | `visible` / `internal`。默认 `visible`。 |
| `source_name` | varchar(128) | 否 | 来源名称，如 toolName、skillName、upload channel。 |
| `file_name` | varchar(255) | 否 | 原始或展示文件名。 |
| `storage_key` | varchar(512) | 否 | 稳定存储 key，可为本地相对 key、对象存储 key 或 artifact key。 |
| `download_url` | varchar(1024) | 否 | 下载地址。 |
| `preview_url` | varchar(1024) | 否 | 预览地址。 |
| `file_size` | bigint | 否 | 文件字节数。与旧 `size` 兼容。 |
| `file_hash` | varchar(128) | 否 | 内容 hash，用于校验、去重或审计。 |
| `metadata_json` | text/json | 否 | 结构化 metadata。区别于通用 `ext_json`，更偏 artifact 原生元信息。 |
| `deleted` | tinyint/int | 否 | 软删除标记，默认 0。 |
| `deleted_at` | datetime | 否 | 软删除时间。 |

### 3.3 旧字段兼容策略

本次不删除旧字段：

| 旧字段 | 兼容策略 |
| --- | --- |
| `artifact_name` | 保留。新代码可优先使用 `fileName`，没有时回退到 `artifactName`。 |
| `storage_type` | 保留。继续表达 `file_ref/object_key/url` 等存储类型。 |
| `storage_ref` | 保留。兼容旧路径或 URL；新代码优先写 `storageKey/downloadUrl/previewUrl`，但 `storageRef` 仍可作为统一回退引用。 |
| `size` | 保留。新代码可同步写 `fileSize` 与 `size`，查询时优先 `fileSize`，为空回退 `size`。 |
| `source_id` | 保留。继续表达 uploadId、scriptExecutionId、fileWriteId 等来源 ID；不再把它默认为 toolCallId。 |
| `ext_json` | 保留。只承载扩展信息，不再承载核心归属字段。 |

## 4. 领域模型对接

### 4.1 ToolInvocationLedgerEntity

新增字段：

```java
private String toolCallId;
```

写入规则：

- `LedgerRecordingService.recordToolCall(...)` 从 `ToolInvokeRequest.getToolCallId()` 读取并设置。
- 如果 `ToolExecutionResult.getToolCallId()` 存在且请求为空，可作为回退。
- 幂等键继续使用 `traceId + toolCallId + step`，但字段本身也要落库。

### 4.2 ArtifactLedgerEntity

新增字段：

```java
private String toolInvocationId;
private String toolCallId;
private String artifactRole;
private String visibility;
private String sourceName;
private String fileName;
private String storageKey;
private String downloadUrl;
private String previewUrl;
private Long fileSize;
private String fileHash;
private String metadataJson;
private Integer deleted;
private Instant deletedAt;
```

默认值策略：

- `artifactRole` 为空时，服务层可视为 `output`，但不强行改写历史对象。
- `visibility` 为空时，服务层可视为 `visible`，但不强行改写历史对象。
- `fileSize` 为空且 `size` 有值时，查询投影可回退使用 `size`。
- `fileName` 为空且 `artifactName` 有值时，展示可回退使用 `artifactName`。
- `storageKey/downloadUrl/previewUrl/storageRef` 至少应存在一个稳定引用。

## 5. 持久化对接

### 5.1 PO 与 Mapper

需要同步更新：

- `ToolInvocationLedgerPO`
- `ArtifactLedgerPO`
- `tool_invocation_ledger_mapper.xml`
- `artifact_ledger_mapper.xml`
- `MysqlToolInvocationLedgerRepository`
- `MysqlArtifactLedgerRepository`

Mapper 的 `resultMap`、`insert` 字段列表和值列表必须保持顺序一致。

### 5.2 Repository 查询能力

Artifact repository 建议新增：

```java
List<ArtifactLedgerEntity> findByToolInvocationId(String toolInvocationId);

List<ArtifactLedgerEntity> findByRunIdAndToolCallId(String runId, String toolCallId);

List<ArtifactLedgerEntity> findByRequestIdAndToolCallId(String requestId, String toolCallId);
```

这些查询默认过滤 legacy pseudo artifact；如果当前 repository 只提供基础查询，也至少需要在 service 查询层过滤：

- `artifactType=llm_response`
- `artifactType=tool_result`
- `storageType=inline_summary`
- `deleted=1`

### 5.3 SQL / DDL

当前项目未发现正式 migration 框架。本次实现时应优先确认是否有隐藏的 schema 管理方式；如果没有，建议新增一个清晰的 SQL 文件，例如：

```text
docs/sql/ledger-tool-artifact-schema-upgrade.sql
```

SQL 只做 additive migration，不删除旧列，不改旧列含义。

推荐索引：

```text
idx_tool_invocation_tool_call_id(tool_call_id)
idx_artifact_tool_invocation_id(tool_invocation_id)
idx_artifact_run_tool_call(run_id, tool_call_id)
idx_artifact_request_tool_call(request_id, tool_call_id)
idx_artifact_deleted(deleted)
```

## 6. 写入链路设计

### 6.1 Tool invocation 写入

当前链路：

```text
ReAct / Skill / Python Tool
  -> ToolInvokeRequest(toolCallId)
  -> DefaultToolRunner
  -> ToolExecutionResult(toolCallId, artifactRefs)
  -> LedgerRecordingService.recordToolCall
  -> tool_invocation_ledger
```

本次调整后：

```text
recordToolCall
  -> toolInvocationId = generated uuid
  -> toolCallId = request.toolCallId or result.toolCallId
  -> artifactRef = first result.artifactRefs
  -> ext.artifactRefs = all result.artifactRefs
  -> save tool_invocation_ledger.tool_call_id
```

本次仍不自动生成 artifact 行。

### 6.2 Artifact 显式写入

当前链路：

```text
调用方显式构造 ArtifactLedgerEntity
  -> LedgerRecordingService.recordArtifact
  -> artifact_ledger
```

本次调整后，显式写入可以携带：

```text
toolInvocationId
toolCallId
artifactRole
visibility
sourceName
fileName
storageKey
downloadUrl
previewUrl
fileSize
fileHash
metadataJson
```

准入规则调整为：

- 禁止 legacy pseudo artifact 仍然保留。
- 必须有来源：`sourceType/sourceId/toolInvocationId/toolCallId` 至少应能说明来源。
- 必须有运行上下文：`runId/requestId/traceId` 至少一个存在。
- 必须有稳定地址：`storageRef/storageKey/downloadUrl/previewUrl` 至少一个存在。

## 7. 查询与投影设计

### 7.1 LedgerRunView

`queryRunView(runId)` 继续按 run 聚合：

- session
- run
- llm invocations
- tool invocations
- artifacts

本次可不改变 DTO 结构，但 artifacts 中的新字段必须能被返回。

### 7.2 LedgerFactService

`toArtifactFact(...)` 建议补充 payload：

```text
toolInvocationId
toolCallId
artifactRole
visibility
sourceName
fileName
storageKey
downloadUrl
previewUrl
mimeType
fileSize
fileHash
metadataJson
```

`artifactRef` 选择顺序建议：

```text
storageRef
storageKey
downloadUrl
previewUrl
```

`componentCode` 继续可用 `artifactType`，`inputSummary` 可优先 `fileName`，没有时回退 `artifactName`。

## 8. 测试策略

至少补充以下测试：

- Tool 调用写入后，`toolInvocation.toolCallId` 等于请求中的 `toolCallId`。
- Tool 调用携带 `artifactRefs` 时，仍只写 tool ledger，不自动新增 artifact。
- 显式 artifact 写入可以携带 `toolInvocationId/toolCallId/fileName/storageKey/visibility/artifactRole/fileHash/metadataJson`。
- artifact 查询视图能返回新字段。
- `recordArtifact(...)` 在只有 `storageKey` 或只有 `downloadUrl` 时可以通过准入。
- `llm_response/tool_result/inline_summary` 仍被拒绝。
- deleted artifact 默认不进入按 tool 查询的正常结果。

## 9. 风险与兼容

- 数据库真实环境需要先执行 additive DDL，再部署包含新 Mapper 字段的代码，否则 insert 会找不到列。
- 如果测试环境使用 mock repository，不会暴露真实 DDL 问题，需要保留 SQL 文件或迁移说明。
- 新字段与旧字段并存时，查询展示必须有清晰回退顺序，避免同一个概念显示两套值。
- `toolInvocationId` 当前由 `recordToolCall(...)` 内部生成。后续 artifact runtime 若要立即拿到该 ID，可能需要额外返回或预登记机制；本次先把字段打通，不解决 registry 时序问题。

## 10. 设计结论

本次变更应保持小而硬：

- `tool_invocation_ledger` 只补最关键的 `tool_call_id`。
- `artifact_ledger` 补齐正式产物索引所需字段。
- 代码层完成实体、PO、Mapper、Repository、Service、测试对接。
- 不提前开发 artifact runtime。

这样后续实现 artifact registry / Python artifacts / skill generatedArtifacts 时，就能直接写入稳定结构，而不是继续把核心关系藏进 `ext_json`。
