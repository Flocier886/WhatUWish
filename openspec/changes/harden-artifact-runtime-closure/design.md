## Context

`complete-artifact-runtime-closure` 已建立 Artifact 的基础运行时闭环：Python 保存真实文件本体，工具显式返回 Artifact descriptor，Java 通过 `ArtifactRuntimeCollector`、per-run registry 和 `ArtifactRuntimeLedgerRecorder` 统一记录关联关系；最终 Summary 使用 `ArtifactSelectionParser` 选择可交付输出，历史读取使用 Artifact Ledger 恢复引用。随后 `normalize-tool-result-content-boundaries` 又收紧了长文本边界：`artifact_read` 的正文只进入受限 `llmObservation`，结构化结果只保留分页和定位元数据。

当前仍有三个风险。第一，Artifact 的准入、元数据质量、最终选择、Replay 与软删除尚缺少一组面向 Rich Tool 分支的端到端契约和回归测试。第二，`ArtifactRuntimeReadService` 仍通过 `PythonArtifactStorageGateway` 调用 Agent 工具 `artifact_read`，并试图从已不再包含正文的 structured result 中取得 `content`；这会混淆 Agent observation 与用户文件读取。第三，未来文件服务尚未开始，当前不能为了“预留”而把本地 `storageKey` 暴露为浏览器 URL。

本变更的利益相关方是 Rich Tool 运行时、ReAct 决策链、Artifact Ledger、Runtime Event / Replay 和即将提交的当前分支。用户文件访问、对象存储和前端文件展示属于后续版本。

## Goals / Non-Goals

**Goals:**

- 固化“真实、可寻址、显式声明的 Artifact”是唯一可登记产物的准入规则。
- 确保产物元数据由生成工具负责，Java 只校验、标准化和持久化，不从正文猜测产品摘要。
- 确保运行完成结果与 History Replay 对最终交付 Artifact 使用同一选择规则。
- 将 `deleted=true` 纳入 Artifact 可用性边界，避免已删除对象重新出现在可读或可交付集合中。
- 移除错误的 Java 内容读取链路，保持 `artifact_read` 仅作为 Agent 的受限文本读取工具。
- 以真实 ReAct、Python 工具与 Java 领域测试证明当前 Rich Tool 分支的 Artifact 语义。

**Non-Goals:**

- 不实现 OSS、S3、MinIO、独立文件服务、签名 URL、下载 API、Preview API 或任何浏览器文件读取。
- 不实现 Markdown、JSON、图片、PDF、DOCX、Excel 等用户侧 Renderer。
- 不实现清理调度、配额、保留策略重试、备份或物理文件删除与 Ledger 的异步同步任务。
- 不修改 Runtime Event 的前端调用级状态聚合或 Rich Tool 过程视觉样式。
- 不建立新的 Rich Tool 专属 Artifact 表、通用 Artifact 中间态表，或将 Artifact 正文放入 Ledger、SSE、Replay、Memory 或通用 Tool Payload。

## Decisions

### 1. Artifact 准入保持显式、单向和工具拥有

Java 仅从 `artifacts`、`generatedArtifacts` 和 map 型 `artifactRefs` 解析候选，并要求候选具有稳定位置和真实 Artifact 所需的元数据。`ArtifactRuntimeCollector` 保持无状态协议解析职责；registry 继续是单 Run 内“tool call -> Artifact”的唯一运行时事实源；Artifact Ledger 是持久化事实源。

普通 `llmObservation`、普通 `result`、LLM 文本、搜索结果和 `artifact_read` 的读取响应不得参与 Artifact 推断。这样可以避免下一阶段文件服务将普通消息误显示为用户文件。

替代方案是通过工具名或长文本字段补猜 Artifact。该方案会重新引入伪产物和多处语义来源，违背当前分支的减法目标，因此不采用。

### 2. 元数据由产出工具提供，Formatter 不读取文件正文

各工具负责提供适合后续展示和 LLM 决策的 `contentSummary`，并同时声明 `artifactRole`、`visibility`、来源、名称、MIME、大小、稳定存储引用和必要的结构化 metadata。Java 可做长度、空值和稳定位置校验，但不得打开文件正文生成摘要。

这与 master 的“文件服务负责文件、运行时账本负责文件引用和元数据”职责一致，也保留了我们当前“完整正文不进入通用 payload”的边界。

替代方案是由 Java formatter 读取 Markdown 或文本后自动摘要。该方案会造成跨存储耦合、额外 IO 和正文泄露风险，因此不采用。

### 3. 最终交付选择与过程 Artifact 事件使用不同投影

`ARTIFACT_CREATED` 表示某个真实 Artifact 已在运行期登记，它可以是过程产物、附件或最终交付候选。最终交付集合则只能来自 `visibility=visible` 且 `artifactRole=output` 的 registry binding：Summary 显式选择有效 `artifactKey` 时使用显式集合；没有有效选择时使用相同候选集合的受控回退。

实时 Run 完成结果和 History Replay 都必须调用同一选择语义。History 只从 Artifact Ledger 恢复 Artifact 元数据和选择关系，不从 LLM 文本、Tool summary 或 pseudo artifact 猜测文件。

替代方案是让每个 Rich Tool 的专属结果表保存一份 file refs。该方案会产生重复事实，并在文件删除、重命名和来源关联变化后导致漂移，因此不采用。

### 4. 软删除是当前可用性边界，不提前建设清理器

所有参与读取、最终选择和历史回放的 Artifact 查询都必须过滤 `deleted=true`。当前仅定义读模型行为：已删除对象不再是可读或可交付候选；未来前端可据此显示受控不可用状态。

`cleanup_expired_artifacts()` 的调度、物理删除后写回 Ledger、存储迁移失败重试等仍留给文件服务/生命周期版本。这样避免在尚无用户文件访问场景时新增后台治理模块。

### 5. 删除 Java 对 Agent `artifact_read` 的内容复用

`artifact_read` 保持 Python Agent 工具：它按 `artifactId` 或 `storageKey`、`offset`、`limit` 返回受限正文 observation 与分页元数据，且不创建 Artifact。Java 不再调用它以取得用户预览内容，也不解析 observation 或不存在的 `structured.content`。

实现时将 `ArtifactRuntimeReadService` 收缩或重命名为仅解析已登记 Artifact 引用的服务，并删除未被正式用户 API 使用的 `ArtifactStorageGateway`、`PythonArtifactStorageGateway` 与内容读取返回模型。未来文件服务版本会用新的、后端拥有的 Artifact Content Access 协议取代它。

替代方案是保留现有 Gateway，等待未来 API 使用。它已经与当前 `artifact_read` 合同不一致，继续保留会制造错误的可用性暗示，因此不采用。

## Risks / Trade-offs

- [删除内部内容读取类导致隐藏调用方编译失败] -> 实现前全仓审计调用点；用编译和定向测试确认无正式消费者，再一次性删除或收缩，避免双轨兼容。
- [工具声明缺失 `contentSummary` 或存储元数据] -> 记录明确的准入拒绝原因，拒绝登记而非生成部分伪产物；补充各生产工具测试。
- [显式 Summary 选择了无效或已删除 Artifact] -> 忽略无效选择并按可见 output 集合受控回退，测试实时与 Replay 行为一致。
- [工具失败但真实文件已保存] -> 已通过准入的 Artifact 事实仍应登记并保持来源关系；工具终态与 Artifact 是否存在分别表达。
- [清理器尚未接入导致 deleted 测试只覆盖账本状态] -> 本变更只验证读模型；物理清理和状态回写作为后续文件服务版本的独立验收。

## Migration Plan

1. 审计现有 Artifact collector、registry、recorder、选择、Replay 和读取服务的调用点，并删除错误内容读取路径。
2. 补齐或收紧各生产工具的 Artifact descriptor 元数据和准入测试，不迁移既有历史 Ledger 行。
3. 在实时完成结果和 History Replay 上增加选择与软删除回归测试。
4. 运行 Java、Python 和真实 ReAct 验收；若发现历史数据不符合新约束，只进行只读兼容或受控降级，不双写新旧语义。
5. 更新交接文档，标注“运行时闭环已完成、用户文件服务未开始”。

本变更不含数据库迁移。回滚只需回退应用代码；既有 `artifact_ledger` 记录和本地 Artifact 文件保持不变。

## Open Questions

- 是否存在未被当前源代码检索捕获的外部模块消费者依赖 `ArtifactRuntimeReadService` 的内容读取方法？实施审计应以全仓编译和模块引用为最终结论。
- `file_write`、`skill_script_runner` 的摘要是否均已由工具自身提供到足以进入下一阶段文件卡片？实施审计应逐工具确认，缺失时只补生产者，不新增全局摘要器。
