## Context

`formalize-rich-tool-runtime-extension` 已将首个 DeepSearch Rich Tool 中可复用的运行时能力收口为三项：`RichRuntimeProgressRecordingService` 负责稳定过程事实、`ArtifactRuntimeRegistrationService` 负责运行中正式 Artifact、`RichRuntimeReplayProjectorRegistry` 负责历史回放扩展。当前缺少将已有调研、文本和网页类 Artifact 聚合为正式报告的第二个业务 Rich Tool。

隔壁公开项目 `D:\JavaStudy\ai-agent-master` 的 Report 具备 Markdown、HTML 和 `ppt` 三种格式，实际主链路为材料读取、上下文截断、Prompt 分流、LLM 流式生成和最终文件上传。其 Java 侧会将完整正文放入 typed output、SSE 终态和前端展示；其 Python 侧使用 URL 直接读取文件。这与本项目的 Artifact、Ledger、Live/Replay 边界不兼容，因此仅复用其已验证的生成逻辑、Prompt 和格式要求。

## Goals / Non-Goals

**Goals:**

- 以 `report_tool` 提供 Markdown、HTML 和 HTML Slides 三种报告交付格式，并使 ReAct 能通过受控 observation 继续利用结果。
- 让 Report 复用正式 Artifact、Rich Progress、Live SSE、History Replay 和文件交付区，而不建立任何垂直旁路。
- 记录 Report 特有的执行状态、输入输出关系和受控摘要；数据库表、字段、索引及约束均使用中文注释。
- 在当前 Live Run 展示模型生成中的增量文本，同时保证报告正文不写入通用事实账本、History Replay 或普通工具结果。
- 将 HTML/Slides 阅读能力沉淀在 Artifact Renderer 体系中，前端只消费 `preview.kind + preview.schemaVersion`。

**Non-Goals:**

- 不生成真实 `.pptx`；本期 `ppt` 等价于可预览、可下载的 HTML Slides Artifact。
- 不新增 Planner/Writer/Reviewer 多 Agent、章节级重试、引用图谱、独立 Report 工作台或图片生成能力。
- 不将 PDF、Office、图片等二进制文件解析或多模态理解纳入首批材料读取；首批可靠支持 Markdown、TXT、HTML、CSV 等文本类 Artifact。
- 不改变现有 Artifact 授权模型、对象存储迁移流程或把 `storageKey`、`storageRef` 暴露给用户端。

## Decisions

### 1. Report 是独立 Python Rich Tool，Java 保持运行时编排与事实边界

Python 新增 `/api/v1/rich-tools/report/stream`，承担材料读取、上下文预算、格式 Prompt、模型流式调用、HTML 包装清洗和最终 Artifact 写入。Java 新增 `report_tool`、Report Stream Client、协议模型、专属状态服务和 observation 组装；它只消费 Python 受控 SSE、写入本项目事实模型并调用通用注册服务。

选择该方案是因为它可直接复用 master 的 Python 生成职责，以及本项目现有 Python LLM/Artifact Storage 能力。Java 直接实现报告生成会复制模型配置、流式解析与文件写入职责；将整个 DeepSearch 协议泛化为万能客户端则会在只有第二个工具前过早扩大平台抽象。

### 2. Java 先授权并解析输入 Artifact，Python 仅消费内部受控描述符

`report_tool` 接收 `task`、`inputArtifactIds`、`outputFileName`、`outputType`。Java 在建立同一条 `ToolInvocation` 后，以当前 Run/Session 与 Artifact Ledger 校验输入 ID：文件必须属于可用、可交付的 Artifact，且为首批可读取的文本类型。通过校验的输入在 Java->Python 内部请求中携带 `artifactId`、名称、MIME、大小、`storageType` 和 `storageKey`；后两者只允许停留在该内部协议和 Python Storage Backend，禁止进入日志摘要、Ledger payload、Runtime Event、Replay、HTTP 文件 API 或前端状态。

Python 使用已有 Local/S3-compatible Artifact Storage Backend 分段读取材料、按格式归一化并依据 `report-runtime` 的上下文预算截断。输入无法访问、格式不支持或预算不足时，Python/Java 必须返回受控错误或限制摘要，不能用本地路径、对象 key 或原始存储异常替代。

这优于让 Python 接受文件 URL 或让 Java 把完整正文塞进请求：前者绕过 Artifact 授权和存储抽象，后者会造成跨语言大载荷、重复内存和输入边界失控。

### 3. 专属投影只保存业务状态和关系，不保存正文或阶段流

新增 `report_execution` 与 `report_execution_input_artifact`：

```text
report_execution
  report_execution_id / tool_invocation_id / python_execution_id
  run_id / session_id / request_id
  task_summary / output_type / output_file_name / status
  input_artifact_count / output_artifact_id
  final_summary / error_code / error_message
  started_at / finished_at / version_no / create_time / update_time

report_execution_input_artifact
  report_execution_id / artifact_id / input_order / create_time
```

部署脚本位于 `docs/sql/report-rich-tool.sql`，使用 `CREATE TABLE IF NOT EXISTS`、唯一键、运行查询索引和外键，并为每个表、字段、索引和约束附中文注释。`report_execution` 与 `tool_invocation_ledger` 一对一，输入关联保持顺序且不复制文件元数据，输出文件继续以 `artifact_ledger` 为权威。

选择薄投影而不是把 Report 放进泛型表或复刻 master 的 `content` 字段，是为了保留输入输出关系、格式与专属状态，同时避免用专属表重复正文、通用过程事实或 Artifact locator。

### 4. 稳定阶段和正文增量使用不同 Runtime Event 合同

Report 使用以下稳定阶段：`inputs_resolved`、`generation_started`、`artifact_created`、`completed`、`failed`。它们由 `RichRuntimeProgressRecordingService` 按上游稳定 ID、调用内连续 sequence 先落 `runtime_event_ledger`，事务提交后发布 `TOOL_PROGRESS`，由 `ReportRuntimeReplayProjector` 从同一事实恢复。

正文增量使用新增 `REPORT_CONTENT_DELTA` Runtime Event 及版本化 `report.content_delta.v1` payload。每条 delta 必须关联 `toolInvocationId`、输出格式和单调 `chunkIndex`，单帧与客户端累计内容均受大小预算限制。它由 Python SSE 到 Java 后直接发布到当前 Run 的 Session Registry，不调用 `RichRuntimeProgressRecordingService`，不拥有持久化事实 ID，不进入 Replay。HTML/Slides 增量仅以纯文本形式显示，不能在生成中作为 HTML 执行。

选择专属 Event Type 而不是滥用 `TOOL_PROGRESS`，是因为后者表示已提交的事实并要求稳定 `runtimeEventId`；逐 token 内容既不适合作为耐久账本，也不应伪装为可回放阶段。Live 连接中断后，现有 Replay 回补稳定阶段和最终 Artifact；临时正文不恢复。

### 5. 输出 Artifact 通过统一注册服务进入 Ledger 与交付区

Python 将最终 Markdown、HTML 或 Slides 内容经现有 Artifact Storage 落为稳定文件，并在终态 SSE 中返回完整内部 `ArtifactRuntimeDescriptor`。Java Report Runtime Fact Service 校验该描述符后调用 `ArtifactRuntimeRegistrationService`；通用服务负责 Artifact Ledger、Run Registry 与提交后 `ARTIFACT_CREATED`。Report 不直接写 Artifact Ledger 或直接发布 Artifact Event。

ReAct observation 仅包含报告已生成的摘要、格式、输入限制、输出 Artifact ID 和后续读取指引；失败时包含受控错误码和可行动说明。报告全文不进入 `TOOL_RESULT`、`response_payload_json`、`report_execution` 或 observation。

### 6. HTML 与 Slides 通过通用 Artifact Preview Profile 和隔离 Renderer 阅读

Artifact Runtime Descriptor/metadata 将携带受控的通用 preview profile。Artifact 模块的 Preview Policy 仅接受白名单中的 `markdown/v1`、`html/v1`、`html-slides/v1`，并在 access state、大小预算和内容类型满足要求时投影给用户端；前端 Renderer Registry 只依据该 descriptor 精确选择 Renderer，不依据工具名、文件扩展名、MIME 或动态 JSON 猜测。

HTML 和 Slides 使用独立 sandbox iframe：禁止同源访问、顶层导航、表单、弹窗与未批准的网络能力；Slides 仅开放满足现有图表/切页效果所需的受控脚本和静态资源策略。未识别的 profile、超过预览预算、无法读取或权限不足时保持既有 `UNAVAILABLE/FORBIDDEN/NOT_FOUND` 降级，下载能力不受可用物理文件的影响。

直接 `dangerouslySetInnerHTML` 虽实现简单，但会使模型生成内容与主应用共享执行上下文；只渲染文本又会丢失 master HTML/Slides 的主要业务效果，因此选择受控 iframe 与版本化 Renderer。

## Risks / Trade-offs

- [Java/Python Local 或 S3 配置指向不同物理存储] → 在 Report 真实验收前核验 Local 根目录或 MinIO endpoint、bucket、prefix 一致；请求失败只返回受控不可用信息。
- [模型输出过长或输入材料过多] → Python 按配置完成单文件、总输入、总上下文和输出预算截断，并将截断数量和限制写入终态摘要。
- [高频 delta 造成 SSE 或浏览器状态膨胀] → 限制单帧、合并频率和单调用保留上限；超过上限只保留尾部/受控状态，完整正文仍从最终 Artifact 获取。
- [HTML/Slides 含不安全或无效内容] → 不在 Live delta 执行 HTML；终态使用 sandbox、CSP/资源白名单和受控 Renderer，无法预览时降级为下载。
- [数据库脚本重复执行或环境已存在半成品表] → 脚本使用幂等建表；部署前在测试库核验表结构、中文注释、索引与外键，生产异常按 Migration Plan 回滚。
- [master 代码的依赖或来源不适配] → 实施前记录采用的文件、许可证/文件头和本项目等价依赖；只迁入 Report 核心，不复制 master URL 文件服务、全文落库或前端结果直渲染。

## Migration Plan

1. 在目标 MySQL 上先执行 `docs/sql/report-rich-tool.sql`，核验 `report_execution`、`report_execution_input_artifact`、字段中文注释、索引、外键和字符集。
2. 部署 Java/Python 代码及 `report-runtime` 配置，确认 Java/Python 指向同一 Local Artifact Root 或同一 MinIO/S3 配置。
3. 先以 Markdown 输入输出完成 Python、Java Ledger、Artifact 和 Replay 定向回归，再启用 HTML/Slides Renderer。
4. 使用真实 MySQL、MinIO、Python 服务和 Live SSE 进行一条 Report Run 验收：输入 Artifact -> 稳定阶段 -> Live delta -> Artifact 创建 -> 下载/预览 -> History Replay。
5. 若出现部署或运行故障，停止暴露 `report_tool` 配置；新增表没有既有业务数据依赖时可按外键顺序删除输入关联表再删除执行表。既有通用 Ledger 与 Artifact 表不回滚、不修改。

## Open Questions

- 无阻塞问题。首批 Report LLM 的模型、超时和输入/输出预算以新建 `report-runtime` YAML 段为准，默认值在实现阶段根据现有 `research-runtime` 的运行配置与真实模型上限确定。

## 参考来源核对

- 已核对 `D:\JavaStudy\ai-agent-master\reactor-tool\reactor_tool\tool\report.py`：可复用格式分流、材料过滤/截断与流式模型生成职责；该文件保留 `Author: liumin.423`、`Date: 2025/7/7` 文件头。
- 已核对 `D:\JavaStudy\ai-agent-master\reactor-tool\reactor_tool\prompt\report.yaml`：可复用 Markdown、HTML、HTML Slides 的 Prompt 与输出格式要求。
- 已核对 `D:\JavaStudy\ai-agent-master\reactor-tool\reactor_tool\util\report_file_util.py`：可复用 HTML 代码围栏和 `html:` 前缀清洗规则。
- 不迁入 `POST /report` 的 URL 文件拼接、`fileInfo` URL 交付、终态 SSE 全文和 `ReportToolOutput.content` 正文持久化；这些职责由本项目的受控 Artifact、Ledger、Runtime Event、Replay 和 Renderer 边界替代。
