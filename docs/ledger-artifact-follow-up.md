# Ledger / Artifact 后续收口清单

## 2026-08-05 Artifact Runtime 收口说明

- Java 不再通过 Agent `artifact_read` 调用读取 Artifact 正文：`ArtifactRuntimeReadService`、`ArtifactStorageGateway`、`PythonArtifactStorageGateway` 与预览结果模型已删除。
- 当前仅保留 `ArtifactRuntimeReferenceResolver` 供领域内部按 `artifactKey` 解析已经登记且可用的引用；它不是 Controller、下载或预览 API，且不得投影 `storageKey`、`storageRef` 或正文给 SSE、Replay 与前端。
- 真实 Artifact 必须由生产工具显式声明完整 descriptor。普通 observation、LLM 文本、搜索候选与 `artifact_read` 读取结果均不得成为 Artifact。
- `deleted=true` 是当前可用性边界：来源事实仍保留，但该对象不得被引用解析、最终交付选择或 Replay 当作可用文件。
- OSS / 文件服务、用户下载/预览 API、前端文件 Renderer 和物理清理调度仍属于后续独立版本；本阶段不提供兼容性的 Java 正文预览路径。

更新时间：2026-08-05

## 2026-08-05 Artifact Runtime 收口验收

- 已完成真实 DeepSearch ReAct：运行 `d2fd9ee6-25ec-4617-a43a-cb98800b9b45` 真实写入两个 Markdown Artifact，History Replay 返回两个受控 `ARTIFACT_CREATED` 事件及完成态关联标识。
- 回放已核对 `artifact_read` observation 只显示受控状态说明；SSE / Replay / 最终 Summary 不包含 Artifact 正文、`storageKey`、`storageRef` 或本地路径。
- DeepSearch 在 `artifact_created` 时同时登记当前 Run 的通用 Artifact registry，因此标准 Summary 选择器可以把可见 `output` Artifact 纳入最终交付候选；过程事实仍由 DeepSearch 专属 Runtime Fact 服务负责。
- Java 定向测试 19 项、Python Artifact 定向测试 33 项、前端 `npm run build` 与 `npm run lint` 均通过。当前 Java Runtime 服务已用本次构建恢复在 `http://127.0.0.1:8091`。
- 本次未建设 OSS、文件服务、下载/预览 API、前端文件 Renderer、物理清理调度或历史 Artifact 自动注入；这些仍是后续独立版本。

本文记录当前版本已经建立、但需要在后续功能入口落地的基础设施，以及尚未解决的正式化问题。它不是把所有未接入代码视为冗余：只要存在明确的产品承接点，就应保留基层能力，待对应板块开发时接入。

## 当前已完成的 Artifact 主链

```text
工具生成文件
-> Python 稳定 artifact storage
-> 显式 artifacts / generatedArtifacts 协议
-> Java runtime registry
-> 当前 tool call 的 LLM observation 发现摘要
-> tool invocation ledger + artifact ledger
-> Summary 最终文件选择和 fileList / artifactRefs 返回
```

正式读取入口为 `artifact_read(storageKey | artifactId)`；`path/name` 只保留兼容用途。读取行为不会创建新的 artifact。

## 应保留的后续基础设施

以下对象目前未必有 controller、历史页面或前端事件调用，但服务目标明确，应保留：

- `ArtifactRuntimeReferenceResolver`：仅供领域内部按 `artifactKey` 解析已登记、未删除且可用的 Artifact 引用。用户下载、预览与跨存储读取必须在后续文件服务版本以新的后端协议实现，不恢复 Agent `artifact_read` 的 Java 正文复用。
- `ArtifactReplayResolver`：后续历史 run 回放、SSE replay、任务详情页恢复最终文本和交付文件时使用。
- `ArtifactDeliveryFileEntity`、`fileList`、`artifactRefs`：后续前端文件卡片、下载入口和最终结果展示的稳定 API 边界。
- `downloadUrl`、`previewUrl`、`mimeType`、`fileHash`、`visibility`、`artifactRole`：后续对象存储、文件服务、富文件预览、权限控制和交付筛选的元数据边界。

本次已删除 `AgentContext.currentToolArtifactSource`：它只被写入和清空，从未被生产代码读取。当前统一 collector 在工具响应返回后登记 artifact，不需要该状态。

## Artifact 后续任务

### 生命周期和存储

- [ ] 为 `cleanup_expired_artifacts()` 接入定时任务或明确的运维命令；当前只有函数和测试，没有实际触发入口。
- [ ] 物理文件被清理后，按 `storageKey` 将对应 artifact ledger 标记为 `deleted=true`；历史查询、memory、replay、下载必须过滤或明确提示已删除。
- [ ] 上线部署时将本地 artifact storage 替换或适配为对象存储/文件服务，并实现下载、预览和鉴权 API。
- [ ] 明确保留期、空间配额、清理失败重试和备份策略；run 结束时不得立即删除已登记 artifact。

### 富工具和前端

- [ ] rich 工具需同时返回自身的 typed structured output 与正式 `artifacts[]`；统一 collector 只消费显式 artifact 协议，不从普通文本猜文件。
- [ ] 需要即时文件卡片时，在 registry 登记成功后增加统一 artifact event projector，再由 SSE/WebSocket 输出；不要让每个 Python 工具各自拼前端事件。
- [ ] 为 PDF、图片、DOCX、表格等增加类型专用读取/解析工具。当前 `artifact_read` 只适合 UTF-8 文本预览。
- [ ] 提升 `file_write`、`skill_script_runner` 的 `contentSummary` 质量；摘要应由产出工具提供，Java formatter 不猜测文件正文。

### 历史与回放

- [ ] 为历史 run 详情、回放和文件读取建立真实 application/controller/SSE 入口，接入现有 read-back 与 replay 基层。
- [ ] 对历史回放补齐 "文件已过期/已删除/无权限/存储迁移失败" 的受控结果与前端展示协议。

## Ledger 截断问题：未修，必须优先处理

当前账本仍存在事实字段被摘要化保存的问题，位置为：

- `LedgerRecordingService.recordLlmCall(...)`
  - `requestSummary` 只取前三条 message，并且每条经 `shorten(...)` 截断到 300 字。
  - `responseSummary` 也经 `shorten(...)` 截断到 300 字。
  - `llm_invocation_ledger.ext` 当前只保存 attributes / callId，没有保存完整 request messages 和完整 response。
- `LedgerRecordingService.recordToolCall(...)`
  - `requestSummary` 和 `responseSummary` 都经 `shorten(...)` 截断到 300 字。
  - 当前完整 tool arguments、outputText、llmObservation、structuredOutput 会写入 `ext`，但不应长期依赖摘要列与 ext 的偶然组合来满足事实回放。

因此，当前 ledger 不能保证完整回答："模型当时实际收到什么、完整返回什么；工具完整输入输出是什么"。

后续修复原则：

- [ ] 摘要列可保留给列表页、检索和日志，但不得作为唯一事实来源。
- [ ] 为 LLM invocation 建立完整 request messages、完整 response、参数、token/finish reason 的持久化字段或结构化 JSON 载荷。
- [ ] 为 tool invocation 建立完整 request、完整 execution result、完整 llmObservation 的稳定事实载荷；保留现有 `ext` 仅作为扩展，不作为不受约束的唯一事实仓库。
- [ ] 数据库列类型必须可容纳完整 JSON / 长文本；迁移时兼容既有摘要数据。
- [ ] 只允许在 LLM context injection、页面预览、日志预览和查询列表中做预算截断，并明确显示截断状态；不得修改 ledger 原始事实。
- [ ] 增加大 prompt、大模型响应、大 tool output 的回归测试，断言持久化原文完整，展示层才截断。

注意：`MemoryInjectionBudgetPolicy` 的 prompt 预算截断、短期 memory summary 的长度上限，以及 artifact formatter 的展示摘要限制，属于运行时 context/memory 预算，不等同于 ledger 截断；它们仍需与完整 ledger 原文分离。

## Memory 板块启动前的检查点

- [ ] 先完成上面的 ledger 完整事实持久化，避免 memory 从被截断的 LLM/tool 账本提取错误知识。
- [ ] 明确 memory 写入来源、候选事实、确认规则、去重、过期、删除、用户/项目/任务作用域。
- [ ] memory 提取和注入都只能读取完整 ledger 事实；进入 LLM prompt 时再通过预算策略生成受控摘要。
- [ ] 为历史 artifact 的 memory 引用保留 artifactKey / storageKey，不把文件正文复制进 memory。

## 验收建议

- [ ] 真实 ReAct：生成文本 artifact，下一轮发现并按 `storageKey` 回读，最终选择交付文件。
- [ ] script runner：生成多个文件、同名文件、工具失败但文件已落盘、重复声明去重。
- [ ] artifact ledger：只出现真实可寻址文件，不出现 LLM 响应、tool summary 或 artifact_read 伪产物。
- [ ] LLM/tool ledger：使用超出 300 字的输入输出，验证原始事实可完整回放，展示摘要才受预算控制。
- [ ] 生命周期：文件过期后，storage、artifact ledger、查询、memory、replay 的删除状态一致。

## Rich Tool 进度事实与中断回放（后续优化）

富工具在单次调用中会产生规划、检索、证据校验、覆盖审查、报告生成等多个阶段。当前阶段可以先将受控阶段事件仅用于本次 Run 的 SSE 实时展示，并在工具结束时把受限的阶段摘要写入最终 `structuredOutput`，供正常完成后的 replay 投影使用。

- [ ] 当产品需要支持“工具中途失败、Java/Python 进程中断或用户稍后重进页面”时，增加正式的 Rich Tool Progress Ledger：每条阶段事实必须具有稳定 `eventId`、`toolCallId` / `toolInvocationId`、顺序、时间、阶段类型、受控展示数据和失败信息。
- [ ] Rich Tool Progress Ledger 记录的是业务阶段事实，不记录 Python 原始 prompt、模型原始响应、完整网页正文、密钥或思维链；这些内容仍按各自的安全与诊断边界处理。
- [ ] 进度事实持久化后，专属 Replay Projector 应优先从该事实流恢复历史阶段；最终 `structuredOutput` 只作为完成态结果和历史兼容降级来源，不能与实时事件形成两套互相矛盾的语义。
- [ ] 实现前先验证 Rich Tool 的事件协议、断线/取消/超时模型以及前端真实产品需求，避免为尚未稳定的阶段 schema 过早建表。

## 2026-07-22 Artifact 真实运行时实测记录

### 已完成并实际验证

- Python artifact storage 已改为稳定目录结构：`data/artifact-storage/<sessionKey>/<runKey>/<artifactId>-<fileName>`。
  - Windows 长路径场景下，session/run 分区、实际文件名和临时文件名都会受路径预算约束；逻辑文件名、`artifactId`、`storageKey` 不会因此丢失。
  - `artifact_save -> artifact_read(storageKey) -> artifact_read(artifactId)` 的真实 FastAPI 调用已经成功验证。
  - Python 回归测试通过：artifact storage、tool observation、skill script runner 共 18 项。
- `artifact_save` 与 `file_write` 在 artifact storage 的路径、权限或配置异常时，会返回正式的 `artifact_storage_error` 工具响应，而不是让 FastAPI 返回 HTTP 500。
- 真实 ReAct 已验证同一 run 内的完整可用链路：
  ```text
  artifact_save
  -> LLM observation 提供 artifactId / storageKey / fileName
  -> 下一轮 LLM 选择 artifact_read(storageKey)
  -> artifact_read 返回文件内容预览
  -> LLM 确认读到了原始 marker 后结束
  ```
- 真实 ReAct 日志已出现 `ledger artifact record`，说明 artifact 已成功落入 MySQL `artifact_ledger`；此前 `idempotency_key` 超长导致 fail-open 跳过的问题已修复。
  - `ArtifactRuntimeLedgerRecorder` 不再把完整 `storageKey` 直接拼入 `idempotency_key`。
  - 现在使用 `artifact:` 加 48 位 SHA-256 摘要，固定 57 字符；完整 `storageKey` 仍保存在 artifact 事实字段中。
  - 已新增长 storage key 的单元测试，验证幂等键固定长度、artifact 仍只落一条。

### 当前测试收尾状态

- `ReActPythonToolFlowLiveTest.shouldRunReactArtifactSaveThenReadByStorageKey()` 已增强为同时断言 MySQL artifact ledger 的 `artifactId`、`storageKey`、来源类型和幂等键。
- 该增强测试第一次真实运行时，生产链路和 artifact ledger 已成功，但测试代码本身在读取 `runId` 时触发了 Java 泛型重载的 `ClassCastException`。
  - 已修正为先取 `Object`，再调用 `toString()`。
  - 全量 `test-compile` 与 `git diff --check` 已通过。
  - 用户选择当天不再重跑；下次如需完整绿灯，只需重跑上述一个测试方法。预期日志中不应再出现 `runtime artifact record one skipped` 或 `idempotency_key` 超长。
- 项目 `ai-agent-station-study-app/pom.xml` 固定了 Surefire 的 `<skipTests>true</skipTests>`；Maven 可完成测试编译，但实际 live test 仍使用 IntelliJ 单方法运行。

### 后续边界，避免误解

- 当前 LLM 已能在**同一 run**的下一轮通过 TOOL observation 发现并读取刚生成的 artifact；这已由真实 ReAct 验证。
- 对于新的独立 run，artifact 虽可通过 artifact ledger、`storageKey`、`artifactId` 被查询和读取，但尚未实现“自动检索历史 artifact 并注入 LLM context”的产品策略。这应在后续 memory/context 工作中与权限、作用域、检索和预算策略一起正式设计，不能用全量历史文件注入替代。
