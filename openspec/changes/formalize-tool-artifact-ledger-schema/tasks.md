# Tool 与 Artifact Ledger 表结构正式化任务拆解

## 进度

- [x] 1. 审计当前 tool/artifact ledger 持久化结构
- [x] 2. 增加数据库 schema upgrade SQL
- [x] 3. 打通 `tool_invocation_ledger.tool_call_id`
- [x] 4. 打通 `artifact_ledger` 新增产物索引字段
- [x] 5. 调整 artifact 准入和查询投影
- [x] 6. 增加 repository 查询能力
- [x] 7. 补充测试与回归验证
- [x] 8. 更新说明和完成核对

## 1. 审计当前 tool/artifact ledger 持久化结构

- [x] 确认项目中没有正式 migration 框架，当前以 MyBatis Mapper 和独立 SQL 说明承接 schema 变更。
- [x] 确认 `tool_invocation_ledger_mapper.xml` 当前 insert/resultMap 字段列表。
- [x] 确认 `artifact_ledger_mapper.xml` 当前 insert/resultMap 字段列表。
- [x] 确认 `MysqlToolInvocationLedgerRepository` 的 entity/PO 双向转换。
- [x] 确认 `MysqlArtifactLedgerRepository` 的 entity/PO 双向转换。
- [x] 确认测试使用的内存 repository 需要同步新增字段和查询能力。

## 2. 增加数据库 schema upgrade SQL

- [x] 新增独立 SQL 文件 `docs/sql/ledger-tool-artifact-schema-upgrade.sql`。
- [x] 为 `tool_invocation_ledger` 增加 `tool_call_id`。
- [x] 为 `artifact_ledger` 增加 `tool_invocation_id`、`tool_call_id`、`artifact_role`、`visibility`、`source_name`、`file_name`、`storage_key`、`download_url`、`preview_url`、`file_size`、`file_hash`、`metadata_json`、`deleted`、`deleted_at`。
- [x] 增加推荐索引：`tool_call_id`、`tool_invocation_id`、`run_id + tool_call_id`、`request_id + tool_call_id`、`deleted`。
- [x] SQL 保持 additive migration，不删除或重命名旧字段。

## 3. 打通 `tool_invocation_ledger.tool_call_id`

- [x] 在 `ToolInvocationLedgerEntity` 增加 `toolCallId` 字段。
- [x] 在 `ToolInvocationLedgerPO` 增加 `toolCallId` 字段。
- [x] 在 `tool_invocation_ledger_mapper.xml` 的 resultMap 增加 `tool_call_id` 映射。
- [x] 在 `tool_invocation_ledger_mapper.xml` 的 insert 字段和值列表中加入 `tool_call_id`。
- [x] 在 `MysqlToolInvocationLedgerRepository` 的 entity -> PO 转换中写入 `toolCallId`。
- [x] 在 `MysqlToolInvocationLedgerRepository` 的 PO -> entity 转换中读取 `toolCallId`。
- [x] 在 `LedgerRecordingService.recordToolCall(...)` 中设置 `toolCallId`，优先使用 request，回退 result。
- [x] 保持现有幂等键策略不退化。
- [x] 保留 `ext` 中的完整 `artifactRefs`、`llmObservation`、`structuredOutput`。

## 4. 打通 `artifact_ledger` 新增产物索引字段

- [x] 在 `ArtifactLedgerEntity` 增加 `toolInvocationId`、`toolCallId`、`artifactRole`、`visibility`、`sourceName`、`fileName`、`storageKey`、`downloadUrl`、`previewUrl`、`fileSize`、`fileHash`、`metadataJson`、`deleted`、`deletedAt`。
- [x] 在 `ArtifactLedgerPO` 增加对应字段。
- [x] 在 `artifact_ledger_mapper.xml` 的 resultMap 增加对应字段映射。
- [x] 在 `artifact_ledger_mapper.xml` 的 insert 字段和值列表中加入对应字段。
- [x] 在 `MysqlArtifactLedgerRepository` 的 entity -> PO 转换中写入新字段。
- [x] 在 `MysqlArtifactLedgerRepository` 的 PO -> entity 转换中读取新字段。
- [x] 保留旧字段 `artifactName/storageType/storageRef/size/extJson` 的兼容写入。
- [x] MySQL adapter 写入时兼容 `fileSize` 与旧 `size`。

## 5. 调整 artifact 准入和查询投影

- [x] `LedgerRecordingService.recordArtifact(...)` 继续拒绝 `artifactType=llm_response`、`artifactType=tool_result`、`storageType=inline_summary`。
- [x] 稳定地址允许 `storageRef/storageKey/downloadUrl/previewUrl` 任一存在。
- [x] 来源允许 `sourceType/sourceId/toolInvocationId/toolCallId` 组合表达。
- [x] 运行上下文继续要求 `runId/requestId/traceId` 至少一个存在。
- [x] 拒绝日志补充 `storageKey/downloadUrl/previewUrl/toolInvocationId/toolCallId` 等关键定位字段。
- [x] `LedgerFactService.toArtifactFact(...)` payload 写入新字段。
- [x] artifactRef 回退顺序为 `storageRef -> storageKey -> downloadUrl -> previewUrl`。
- [x] 名称显示优先 `fileName`，回退 `artifactName`。
- [x] size 显示优先 `fileSize`，回退 `size`。
- [x] `LedgerMemoryExtractor` 支持从新字段解析 artifact 名称、来源和稳定引用。

## 6. 增加 repository 查询能力

- [x] 在 `IArtifactLedgerRepository` 增加 `findByToolInvocationId(String toolInvocationId)`。
- [x] 在 `IArtifactLedgerRepository` 增加 `findByRunIdAndToolCallId(String runId, String toolCallId)`。
- [x] 在 `IArtifactLedgerRepository` 增加 `findByRequestIdAndToolCallId(String requestId, String toolCallId)`。
- [x] 在 DAO 层增加对应查询方法。
- [x] 在 MyBatis Mapper XML 增加对应 select。
- [x] 查询默认过滤 `deleted=1`。
- [x] 查询默认过滤 legacy pseudo artifact。
- [x] 更新内存测试仓储实现，保持单元测试一致。

## 7. 补充测试与回归验证

- [x] 扩展 `LedgerArtifactSemanticsTest`，覆盖普通 LLM/Tool 不产生 artifact、Tool artifactRefs 只留在 tool ledger、Tool invocation 可读取 `toolCallId`。
- [x] 增加 artifact schema 对接测试，覆盖 `toolInvocationId/toolCallId/artifactRole/visibility/fileName/storageKey/downloadUrl/previewUrl/fileSize/fileHash/metadataJson`。
- [x] 覆盖只有 `storageKey` 或只有 `downloadUrl` 时可通过准入。
- [x] 覆盖 legacy pseudo artifact 仍被拒绝。
- [x] 覆盖按 `toolInvocationId`、`runId + toolCallId`、`requestId + toolCallId` 查询 artifact。
- [x] 覆盖 deleted artifact 不进入默认查询结果。
- [x] 回归 `LedgerFactServiceTest` 和 `LedgerMemoryExtractorTest`。
- [x] 执行 Maven `test-compile` 和直接 JUnitCore 验证。

## 8. 更新说明和完成核对

- [x] 更新必要注释，明确新增字段用于真实可复用产物索引。
- [x] 保持本次范围只做 schema/code docking。
- [x] artifact runtime registry 留给后续任务。
- [x] `ext_json` 不再作为核心归属字段承载位置。

## 完成标准

- [x] `tool_invocation_ledger` 可以结构化保存并查询 `tool_call_id`。
- [x] `artifact_ledger` 可以结构化保存 tool 归属、产物角色、可见性、文件名、存储 key、下载预览、hash、metadata、软删除字段。
- [x] 旧字段保持兼容，已有 ledger/artifact 语义测试不退化。
- [x] 普通 LLM/Tool 调用不会因为本次新增字段重新产生伪 artifact。
- [x] 后续 artifact runtime 可以直接通过新字段写入可复用产物，不需要把核心关系塞进 `ext_json`。
