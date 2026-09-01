# Artifact 运行时链路任务拆解

## 进度

- [x] 1. 审计当前 artifact 运行时来源
- [x] 2. 标准化 Python artifact 响应协议
- [x] 3. 新增 Java artifact runtime descriptor 与 collector
- [x] 4. 打通 tool invocation 到 artifact ledger 的写入时序
- [x] 5. 接入 Python / skill / file 工具产物来源
- [x] 6. 保持 observation、memory、ledger 边界
- [x] 7. 补充测试与回归验证
- [x] 8. 更新说明和完成核对

## 1. 审计当前 artifact 运行时来源

- [x] 确认 `PythonToolResponseEntity.artifacts` 当前字段结构和 Java 解析方式。
- [x] 确认 `ToolResultPayload.artifactRefs` 与 `ToolExecutionResult.artifactRefs` 当前只保存字符串引用。
- [x] 确认 `SkillScriptRunnerTool` 从 Python response / structured 中抽取 artifact refs 的逻辑。
- [x] 确认 Python `artifact_save` 返回的 artifact 字段。
- [x] 确认 Python `file_write` 当前没有返回 artifact，需要纳入本次补齐。
- [x] 确认 Python `artifact_read` 是读取动作，不应新增 artifact。
- [x] 确认 `LedgerRecordingService.recordArtifact(...)` 当前准入规则可复用。
- [x] 确认 `recordToolCall(...)` 当前是否需要改为返回 tool invocation 实体或 ID。

## 2. 标准化 Python artifact 响应协议

- [x] 扩展 `ToolArtifact` 模型，兼容新增可选字段：`fileName`、`artifactRole`、`visibility`、`sourceType`、`sourceName`、`storageKey`、`downloadUrl`、`previewUrl`、`mimeType`、`fileSize`、`fileHash`、`metadata`。
- [x] 更新 `BasePythonTool.artifact(...)`，允许构造扩展字段，同时兼容旧调用。
- [x] 更新 `artifact_save`，返回 `fileName/storageRef/fileSize/mimeType/sourceType/sourceName/metadata`。
- [x] 更新 `file_write`，写出工作区稳定文件后返回 artifacts 列表。
- [x] 更新 `skill_script_runner._stage_generated_artifacts(...)`，为 staged artifacts 补充 `fileName/fileSize/sourceType/sourceName/metadata`。
- [x] 确认 `artifact_read` 不返回 artifacts，只返回读取结果和内容预览。
- [x] 更新 Python README 或工具协议说明，解释 `artifacts` 与 `llmObservation/structured` 的职责区别。

## 3. 新增 Java artifact runtime descriptor 与 collector

- [x] 新增 `ArtifactRuntimeDescriptor`，表达运行时工具产物。
- [x] 新增 `ArtifactRuntimeCollector` 或等价服务，从工具结果提取 descriptors。
- [x] Collector 支持从 Python raw payload 的 `artifacts` 提取产物。
- [x] Collector 支持从 `structuredOutput.generatedArtifacts` 提取产物。
- [x] Collector 支持从 `structuredOutput.artifacts` 和 map 型 `artifactRefs` 提取产物。
- [x] Collector 仅在有稳定地址时生成 descriptor，地址来源包括 `storageRef/storageKey/downloadUrl/previewUrl/path`。
- [x] Collector 不从普通 observation、普通 outputText、普通 structuredOutput 自动猜 artifact。
- [x] Collector 为 descriptor 补默认 `artifactRole=output`、`visibility=visible`、`sourceName=toolName`。
- [x] Collector 对同一次工具调用中的重复产物去重。

## 4. 打通 tool invocation 到 artifact ledger 的写入时序

- [x] 调整 `LedgerRecordingService.recordToolCall(...)`，使其返回本次 tool invocation 实体、ID 或可查询结果。
- [x] 如果幂等跳过已有 tool invocation，需要能返回已有记录或已有 `toolInvocationId`。
- [x] 新增 `ArtifactRuntimeLedgerRecorder` 或等价服务，负责 descriptor -> `ArtifactLedgerEntity`。
- [x] `ArtifactRuntimeLedgerRecorder` 写入 `runId/sessionId/requestId/traceId/toolInvocationId/toolCallId/sourceType/sourceName`。
- [x] 幂等键按 `runId/requestId + toolCallId + fileName + stableRef` 生成。
- [x] 写入时复用 `LedgerRecordingService.recordArtifact(...)`，不绕过 artifact 准入。
- [x] artifact 写入失败必须 fail-open，不影响 tool 调用主流程。
- [x] 保留 tool ledger 中 `artifactRef` 和 `ext.artifactRefs/rawPayload` 作为排查与回填依据。

## 5. 接入 Python / skill / file 工具产物来源

- [x] 在 `DefaultToolRunner` 或 ledger 分发处调用 artifact runtime recorder。
- [x] Python `artifact_save` 产生的 artifact 应自动进入 `artifact_ledger`。
- [x] Python `file_write` 产生的 artifact 应自动进入 `artifact_ledger`。
- [x] skill script runner 的 `generatedArtifacts` 应自动进入 `artifact_ledger`。
- [x] 普通 Python 工具显式返回 `artifacts` 时，应自动进入 `artifact_ledger`。
- [x] `artifact_read` 不应自动新增 artifact 记录。
- [x] 普通 Java 工具如果只返回 observation/structuredOutput，不应自动新增 artifact。
- [x] 如已有用户上传入口，增加显式 artifact 记录入口；如没有，仅保留 sourceType 和后续接入说明。

## 6. 保持 observation、memory、ledger 边界

- [x] 确认工具 observation 继续展示产物摘要和读取建议，但不拼完整文件内容。
- [x] 确认 `structuredOutput` 继续留在 tool ledger ext，不整体复制到 artifact ledger。
- [x] 确认 `artifact_ledger` 只保存文件/对象索引和摘要，不保存完整大文件内容。
- [x] 确认 `LedgerMemoryExtractor` 只读取真实 artifact，不因 runtime 接入重新接纳 legacy pseudo artifact。
- [x] 确认 `LedgerFactService` artifact fact 能展示新增 runtime 写入的 artifact 字段。
- [x] 确认 `queryArtifactsByRunIdAndToolCallId` 等查询可查到 runtime 写入产物。

## 7. 补充测试与回归验证

- [x] 新增或扩展 Java 测试：collector 能从 Python artifacts 提取 descriptor。
- [x] 新增或扩展 Java 测试：collector 能从 skill `generatedArtifacts` 提取 descriptor。
- [x] 新增或扩展 Java 测试：collector 不从普通 structuredOutput 猜 artifact。
- [x] 新增或扩展 Java 测试：tool 调用写入后 artifact ledger 包含 `toolInvocationId/toolCallId/sourceName/fileName/storageRef/fileSize`。
- [x] 新增或扩展 Java 测试：重复 artifact 写入保持幂等。
- [x] 新增或扩展 Java 测试：`artifact_read` 不产生新 artifact。
- [x] 扩展 Python 测试：`artifact_save` 返回完整 artifact 元信息。
- [x] 扩展 Python 测试：`file_write` 返回 artifact 元信息。
- [x] 扩展 Python 测试：`skill_script_runner` generated artifacts 包含可落账字段。
- [x] 回归 `LedgerArtifactSemanticsTest`。
- [x] 回归 `LedgerFactServiceTest`。
- [x] 回归 `LedgerMemoryExtractorTest`。
- [x] 回归 `RunLifecycleOwnershipTest`。
- [x] 执行 Maven `test-compile`，确认 Java 编译通过。
- [x] 执行 Python pytest 相关工具测试。

## 8. 更新说明和完成核对

- [x] 更新必要中文注释，说明 artifact runtime collector 的边界。
- [x] 更新 `docs/ledger-memory-artifact-upgrade-handoff.md` 或新增运行时链路说明。
- [x] 说明当前仍使用本地文件路径/暂存目录作为 `storageRef`，后续对象存储、下载、预览接口另起任务。
- [x] 说明 Python 工具不直接访问 ledger，统一由 Java runtime 写入。
- [x] 检查没有恢复 `llm_response/tool_result/inline_summary` 伪 artifact 写入。

## 完成标准

- [x] Python `artifact_save`、`file_write`、skill script runner 生成文件后，Java 运行时能自动写入 `artifact_ledger`。
- [x] artifact 记录能绑定到对应 `tool_invocation_id` 和 `tool_call_id`。
- [x] 普通 LLM/Tool 调用仍不会产生伪 artifact。
- [x] artifact 写入失败不会中断 agent 主流程。
- [x] memory 和 run view 能读取 runtime 写入的真实 artifact。
- [x] 关键 Java 和 Python 测试通过。

