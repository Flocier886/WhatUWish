# Artifact 运行时链路设计

## 1. 设计原则

本次设计吸收 master 的职责模型，但不照搬完整实现：

- 工具负责执行任务并返回事实：`toolResult`、`llmObservation`、`structuredOutput`、`artifacts`。
- tool invocation ledger 负责记录工具调用事实。
- artifact runtime collector 负责从工具结果中识别真实可复用产物。
- artifact ledger 负责保存产物索引和来源绑定。
- memory/replay/context 只能消费经过整理的 artifact 引用和摘要，不直接混用数据库记录或大文件内容。

一句话：工具不直接写库，ledger 不猜业务语义，collector 只识别明确声明的 artifact。

## 2. 当前项目链路

当前主链路如下：

```text
ReActAgent
  -> ToolInvokeRequest(toolCallId, runId/requestId/sessionId)
  -> DefaultToolRunner.run(...)
  -> BaseTool.execute(...)
  -> ToolResultPayload / PythonToolResponseEntity / SkillExecutionResult
  -> ToolExecutionResult(artifactRefs)
  -> LedgerFactService.recordToolCall(...)
  -> LedgerRecordingService.recordToolCall(...)
  -> tool_invocation_ledger
```

已存在的 artifact 信息来源：

- `PythonToolResponseEntity.artifacts`
- `PythonToolResponseEntity.structured`
- `ToolResultPayload.artifactRefs`
- `ToolResultPayload.rawPayload`
- `SkillScriptRunnerTool` 返回的 `structured.generatedArtifacts`
- `artifact_save` 返回的 `artifacts`
- `file_write` 当前未返回 artifact，需要补齐

缺口：

- `ToolExecutionResult` 只有字符串 `artifactRefs`，没有完整 artifact descriptors。
- `recordToolCall(...)` 不返回保存后的 `toolInvocationId`。
- 没有 collector 把 Python/skill artifact 元信息转为 `ArtifactLedgerEntity`。
- 没有在 tool call 完成后自动写 `artifact_ledger`。

## 3. 参考 master 的关键取向

master 中有几个值得吸收的设计点：

### 3.1 ToolArtifactRegistry

master 的 registry 是当前请求运行期内的工具产物登记簿，核心能力：

- 按 `toolCallId + toolName + file` 绑定工具和文件。
- 对产物去重。
- 区分 visible 和 internal 文件。
- 给 summary/context 提供 `artifactKey` 和文件摘要。

本项目可以采用更轻量的 collector：

- 不一定需要维护兼容的 `productFiles/taskProductFiles`。
- 需要保留 `toolCallId/toolName/sourceType/visibility`。
- 需要支持从 `ToolExecutionResult` 中提取 descriptors。

### 3.2 recordArtifacts

master 的 recorder 通过 `ArtifactRecordCommand` 批量写入 artifact ledger，字段偏文件索引：

- `runId`
- `requestId`
- `toolInvocationId`
- `toolCallId`
- `artifactRole`
- `visibility`
- `sourceType`
- `sourceName`
- `fileName`
- `storageKey`
- `downloadUrl`
- `previewUrl`
- `mimeType`
- `fileSize`
- `fileHash`
- `metadataJson`

本项目已经有接近字段，因此应直接投影到 `ArtifactLedgerEntity`，并复用 `LedgerRecordingService.recordArtifact(...)` 做准入和幂等。

### 3.3 rich output 与 artifact 分离

master 对 rich tool output 使用专门表保存结构化细节，文件引用通过 artifact ledger 回填。本项目当前不引入 rich output 专表，但要守住同样边界：

- `structuredOutput` 继续留在 tool ledger ext。
- artifact ledger 只保存可复用文件/对象索引。
- 后续如有 rich output 专表，可以从 artifact ledger 反查文件引用。

## 4. 推荐新增对象

### 4.1 ArtifactRuntimeDescriptor

建议新增领域对象：

```java
public class ArtifactRuntimeDescriptor {
    private String artifactId;
    private String name;
    private String artifactType;
    private String artifactRole;
    private String visibility;
    private String sourceType;
    private String sourceName;
    private String fileName;
    private String storageType;
    private String storageRef;
    private String storageKey;
    private String downloadUrl;
    private String previewUrl;
    private String contentSummary;
    private String mimeType;
    private Long fileSize;
    private String fileHash;
    private Map<String, Object> metadata;
}
```

职责：

- 表达运行时工具产物，不直接等同数据库 entity。
- 承接 Python/skill/file_write 返回的不同字段风格。
- 统一由 mapper 转成 `ArtifactLedgerEntity`。

### 4.2 ArtifactRuntimeCollector

建议新增服务或组件：

```java
public interface ArtifactRuntimeCollector {
    List<ArtifactRuntimeDescriptor> collect(ToolInvokeRequest request,
                                            ToolExecutionResult result,
                                            AgentContext context);
}
```

职责：

- 从 `ToolExecutionResult.rawPayload`、`structuredOutput`、`artifactRefs` 中提取明确 artifact。
- 只接受具备稳定地址的对象。
- 不把普通字符串 observation、普通 `structuredOutput` 自动猜成 artifact。
- 为不同来源补默认字段。

提取顺序建议：

1. Python raw payload 中的 `artifacts`。
2. `structuredOutput.generatedArtifacts`。
3. `structuredOutput.artifacts`。
4. `structuredOutput.artifactRefs` 中的 map 类型对象。
5. `ToolExecutionResult.artifactRefs` 只作为兜底引用，必须能从 ref 推出稳定地址和名称时才建 descriptor。

### 4.3 ArtifactRuntimeLedgerRecorder

建议新增一个薄服务，避免 `DefaultToolRunner` 直接拼 entity：

```java
public class ArtifactRuntimeLedgerRecorder {
    void recordToolArtifacts(AgentContext context,
                             ToolInvokeRequest request,
                             ToolExecutionResult result,
                             ToolInvocationLedgerEntity toolInvocation);
}
```

如果不希望改 `recordToolCall(...)` 返回值，也可以提供：

```java
void recordToolArtifacts(AgentContext context,
                         ToolInvokeRequest request,
                         ToolExecutionResult result,
                         String toolInvocationId);
```

关键是 artifact 写入必须拿到：

- `runId`
- `sessionId`
- `requestId`
- `traceId`
- `toolCallId`
- `toolInvocationId`
- `toolName`
- `sourceType`

## 5. Tool invocation 与 artifact 写入时序

当前 `recordToolCall(...)` 内部生成 `toolInvocationId`，但不返回。为了正确绑定 artifact，有两种方案：

### 方案 A：让 recordToolCall 返回 ToolInvocationLedgerEntity 或 toolInvocationId

推荐方案。

```text
recordToolCall(...)
  -> 构造 ToolInvocationLedgerEntity
  -> save
  -> return entity
DefaultToolRunner
  -> artifactRuntimeLedgerRecorder.recordToolArtifacts(..., entity.getToolInvocationId())
```

优点：

- artifact 与 tool invocation 强绑定。
- 不需要额外查询。
- 幂等逻辑更清晰。

注意：

- 如果 tool invocation 已因幂等跳过，`recordToolCall(...)` 应能返回已有记录或至少返回已有 `toolInvocationId`。
- 若 repository 目前不能按幂等键返回完整记录，需要补接口或在保存前生成稳定 ID。

### 方案 B：artifact 只绑定 toolCallId，toolInvocationId 后续查询回填

备选方案。

优点：

- 对现有 `recordToolCall(...)` 方法改动小。

缺点：

- artifact 与 tool invocation 的强关联变弱。
- 回放和 rich output 读取会依赖 `runId + toolCallId`。
- 后续仍可能需要补回 `toolInvocationId`。

本次建议采用方案 A。

## 6. 字段映射规则

### 6.1 Python ToolArtifact 字段升级

当前 Python `ToolArtifact` 只有：

- `name`
- `artifactType`
- `storageType`
- `storageRef`
- `contentSummary`

建议扩展为兼容字段：

- `fileName`
- `artifactRole`
- `visibility`
- `sourceType`
- `sourceName`
- `storageKey`
- `downloadUrl`
- `previewUrl`
- `mimeType`
- `fileSize`
- `fileHash`
- `metadata`

旧字段继续保留，Java collector 要兼容老格式。

### 6.2 默认值

| 字段 | 默认值 |
| --- | --- |
| `artifactRole` | `output` |
| `visibility` | `visible` |
| `sourceType` | 根据工具来源：`python_artifact`、`skill_generated_artifact`、`file_write`、`artifact_save`、`user_upload` |
| `sourceName` | `result.toolName` 或 descriptor 中显式值 |
| `fileName` | `fileName -> name -> artifactName -> path 文件名 -> storageRef 文件名` |
| `storageType` | 显式值；没有时根据地址推断 `file_ref/object_key/url` |
| `storageRef` | `storageRef -> storageKey -> downloadUrl -> path` |
| `storageKey` | 本地文件可用相对 artifact key；暂时没有时可为空 |
| `contentSummary` | descriptor summary；没有时使用工具 observation 的短摘要，但不能保存完整大文本 |
| `mimeType` | 显式值；没有时按文件后缀粗略推断 |

### 6.3 幂等键

artifact 幂等键建议：

```text
artifact:tool:<runId>:<toolCallId>:<fileName>:<stableRef>
```

若缺少 runId：

```text
artifact:tool:<requestId>:<toolCallId>:<fileName>:<stableRef>
```

stableRef 取值顺序：

```text
storageRef -> storageKey -> downloadUrl -> previewUrl
```

## 7. 各来源处理

### 7.1 artifact_save

`artifact_save` 已是显式产物工具，应进入 artifact ledger。

需要补充：

- `fileName`
- `fileSize`
- `mimeType` 或 `artifactType`
- `sourceType=artifact_save`
- `sourceName=artifact_save`
- `storageRef` 继续保存本地路径
- `metadata` 中保留原始 `name`、内容长度、是否截断等

### 7.2 file_write

`file_write` 当前只是写工作区文件。只要它写出的是工作区内稳定文件，就应作为 artifact 候选。

需要补充：

- 返回 `artifacts` 列表。
- `artifactType=file` 或按后缀推断。
- `sourceType=file_write`
- `storageType=file_ref`
- `storageRef=写出的文件路径`
- `fileName=target.name`
- `fileSize=target.stat().st_size`

### 7.3 skill_script_runner generatedArtifacts

当前 Python runner 会把临时工作区中新生成或修改的文件复制到 artifact 暂存区，并返回 `generatedArtifacts`。

Java collector 应识别：

- `response.artifacts`
- `structured.generatedArtifacts`
- `structured.artifactRefs`

映射：

- `sourceType=skill_generated_artifact`
- `sourceName=skill_script_runner`
- `artifactRole=output`
- `visibility` 默认 `visible`，如果后续 Python artifact 标记 internal，则改为 `internal`
- `metadataJson` 保留 `skillName/scriptName/actionName/skillExecutionId/runtime/artifactCaptureStatus`

### 7.4 普通 Python 工具 artifacts

普通 Python 工具只要显式返回 `artifacts`，就可进入 artifact ledger。

注意：

- 不能从普通 `structured` 自动猜文件，除非字段明确是 `artifacts/generatedArtifacts/artifactRefs`。
- 如果 artifact 只有 `name` 没有稳定地址，应拒绝。

### 7.5 artifact_read

`artifact_read` 是读取动作，不应因为读取了文件而新增 artifact。

如果未来要记录“读取过哪个 artifact”，应进入 tool invocation ledger 或单独访问记录，不应作为新 artifact 写入。

### 7.6 用户上传

本次如果项目已有用户上传入口，可新增显式调用：

```java
recordUploadedArtifact(...)
```

如果没有入口，只预留 sourceType：

```text
user_upload
```

并在 tasks 中不强行实现上传 API。

## 8. Observation 与 context 约定

artifact runtime 补齐后，工具 observation 仍应遵守：

- 必须告诉模型产生了哪些产物。
- 展示文件名、简短摘要、稳定引用或读取方式。
- 不直接拼完整文件内容，除非本工具本身就是读取工具并有预览上限。
- `artifactRefs` 保留给系统层，`llmObservation` 保留给模型层。

推荐 observation 中的产物摘要格式：

```text
已生成产物：
- fileName: report.md
  artifactRef: artifacts/run-xxx/report.md
  artifactType: markdown
  后续读取：可使用 artifact_read 读取该产物摘要或正文预览。
```

## 9. 错误与降级

artifact 写入必须 fail-open：

- tool 调用成功但 artifact 写入失败，不应让 agent 主流程失败。
- 失败应写日志，保留 `tool_invocation_ledger.ext.artifactRefs/rawPayload`，方便后续排查或回填。
- 如果 artifact 记录重复，按幂等跳过。
- 如果 artifact 缺少稳定地址，拒绝写入并记录原因。

## 10. 测试设计

### 10.1 Java 单元测试

新增测试建议：

- `ArtifactRuntimeCollectorTest`
  - 从 Python raw payload `artifacts` 提取 descriptor。
  - 从 `structured.generatedArtifacts` 提取 descriptor。
  - 不从普通 `structuredOutput` 或普通 observation 猜 artifact。
  - 过滤缺少稳定地址的伪 artifact。

- `ArtifactRuntimeLedgerRecorderTest`
  - 将 descriptor 转为 `ArtifactLedgerEntity`。
  - 补齐 run/session/request/trace/toolCallId/toolInvocationId/sourceName。
  - 生成稳定幂等键。
  - 重复写入不产生重复 artifact。

- `DefaultToolRunnerArtifactRuntimeTest`
  - Python 工具返回 artifacts 后，tool ledger 和 artifact ledger 都有记录。
  - `file_write` 写出文件后进入 artifact ledger。
  - `artifact_read` 不产生新的 artifact。

### 10.2 Python 测试

扩展：

- `test_tool_observations.py`
  - `artifact_save` 返回完整 artifact 元信息。
  - `file_write` 返回 artifact 元信息。
  - `artifact_read` 不返回 artifacts。

- `test_skill_script_runner.py`
  - `generatedArtifacts` 包含 `fileName/storageRef/fileSize/source metadata`。

### 10.3 回归测试

继续跑：

- `LedgerArtifactSemanticsTest`
- `LedgerFactServiceTest`
- `LedgerMemoryExtractorTest`
- `RunLifecycleOwnershipTest`

## 11. 风险

- 如果 `recordToolCall(...)` 改为返回 entity，调用点和测试需要同步改。
- 如果 artifact 写入发生在 tool ledger 保存前，会拿不到 `toolInvocationId`，因此必须先记录 tool invocation。
- Python artifact schema 扩展必须兼容旧字段，避免破坏已有测试。
- 本地文件路径作为 `storageRef` 足够当前阶段使用，但后续部署到远程环境时需要再接对象存储或下载预览服务。
- 不要为了快速接通，把所有 `artifactRefs` 字符串都无条件写入 artifact；必须有稳定地址和基本名称。

## 12. 设计结论

本次实现应以 `ArtifactRuntimeCollector + ArtifactRuntimeLedgerRecorder` 为核心，完成从工具结果到 artifact ledger 的主链路。工具只返回明确产物，collector 做标准化和去重，ledger service 做准入和落库。

这能让本项目向 master 的成熟 ledger/artifact 方向靠近，同时保持当前项目的轻量结构，不提前引入 rich output 专表、对象存储和前端展示大改。
