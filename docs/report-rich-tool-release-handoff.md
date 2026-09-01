# Report Rich Tool 阶段交接

> **当前补充更新（2026-08-31，`stabilize-artifact-tool-handoffs`）：** 已完成 DeepSearch -> Report 的
> 运行时受控 Artifact handoff，目的不是把两个工具强制串联，而是消除“LLM 从 observation 转抄 Artifact ID、再手工
> 填入 Report 参数”的不稳定中转步骤。
>
> 当前 `report_tool` 保留显式 `inputArtifactIds` 的精确选择模式；当该参数缺省时，Java 仅从当前
> `AgentContext.artifactRuntimeRegistry` 中筛选由 `deep_search_tool` 生成、类型为
> `research_source_package`、`visible + output`、且属于当前 Run 的 Artifact。随后仍由原有
> `ReportInputArtifactResolver` 从 `artifact_ledger` 校验 Run / Session、软删除、文本类型、大小预算和
> locator 完整性，最后才私下向 Python 传递已授权的输入 descriptor。自动模式不会扫描 Session 历史、不会混入
> 普通文件/旧报告/图片，也不会暴露 `storageType`、`storageKey` 或 `storageRef`。
>
> 已通过离线 Java 定向回归：`ReportRichToolSupportTest` 6 项、`DeepSearchRichToolSupportTest` 13 项均通过；
> `mvn -o -pl ai-agent-station-study-domain -am compile` 通过。已覆盖显式优先、自动发现、空候选、跨 Run 排除、
> 实际输入关联持久化和 locator 不进入 LLM observation。仍待用户以正常启动方式进行真实自然任务验收：从“调研后
> 交付正式报告”的用户请求验证 Agent 直接调用 Report，且不再要求转抄 Artifact ID 或调用 `artifact_read`。
>
> 本次不重构 `PythonToolAdapter`。普通 Python Tool 应按“纯通用 / 边界型普通 / Rich Tool”重新治理的事项已
> 记录为后续独立变更：优先审计 `artifact_save`、文件写入、`web_fetch` 及一切可能将 locator、路径或受控 Artifact
> 身份回显到 observation 的工具；不得在本次 Report handoff 中偷换为全工具重构。未经用户批准，不提交、推送或归档。

> **当前补充更新（2026-08-31，`harden-report-stream-diagnostics`）：** 本次真实 Runtime 调用中，Report
> 于 `inputs_resolved -> generation_started` 后等待约 97.5 秒收到上游 HTTP 200，随即被旧 Python 流解析逻辑收敛为
> `report_internal_error`。该历史请求没有记录原始上游帧，因此不能倒推并断言当时 provider 的精确 payload；已确认的
> 代码缺口是 `choices[0]` 或其 `delta` 非对象时触发的未捕获 `AttributeError`，再被最外层吞掉。
>
> 本次已完成的修复：Report SSE 客户端现校验 JSON 根、`choices`、首个 choice、`delta` 与正文类型，非法形态统一返回
> `report_llm_response_invalid`；Python 服务端记录 execution ID、稳定错误码及不含异常消息/源码行的调用栈位置，外部
> SSE/Java/前端继续只接收受控错误码和安全摘要。定向测试 `21 passed`、OpenSpec strict 校验通过，并以当前 provider
> 完成最小真实流请求验证，正常接收到正文。
>
> 本次尚未完成的验收是用户重启 Python 服务后的完整 Runtime `report_tool` 复测：应使用真实输入 Artifact 核验
> `inputs_resolved -> generation_started -> artifact_created -> completed`；若 provider 再返回非标准帧，终端应出现
> `report_llm_response_invalid` 的受控日志而非 `report_internal_error`。本补充不修改 Report 主链、Prompt、Artifact、
> Java、Ledger、Live、Replay 或当前图片工作台未提交改动。未经用户批准，不提交、推送或归档。

> **当前权威更新（2026-08-29）：** 原 `add-report-rich-tool` 的 Java、Artifact、Ledger、Live、Replay 和
> Reader 接入仍保留，但其 Python Report 主链已经被后续审查否决。纠偏变更
> `restore-report-master-core-parity` 已将公开 master 的 `report / markdown_report / html_report / ppt_report`
> 主链及 Markdown、HTML、HTML task、fix HTML、PPT 全部 Prompt 实体迁入本仓库，只有 Artifact、LLM、SSE 与
> 正式交付边界做适配；`template_type=fix` 已验证实际选择完整 fix HTML Prompt。
>
> 本纠偏的代码、定向回归和真实验收已完成：Python Report 定向回归 `14 passed`、Python 编译检查、零跨仓库
> 运行时引用、Java Report/Artifact 定向回归 `11 passed`、前端 Report/Renderer 定向回归 `17 passed`、前端 lint
> 与 build 均通过。真实模型经 Python 正式 SSE 生成普通 HTML（`338` 条正文 delta、约 `34 KB` Artifact）与
> HTML Slides（`374` 条正文 delta、约 `36.8 KB` Artifact），二者均保留输入业务数据、清除 `<think> + Html: +
> fenced HTML` 包装并产生完整 HTML 文档。普通 Markdown 的真实 Artifact 交付也已复核。
>
> 成功 Java ReAct Run `79252950-3311-44d2-b399-26d43057af6c` 已验证真实 `artifact_save -> report_tool -> Python
> SSE -> Live delta -> Ledger / 专属执行投影 -> Artifact -> Replay` 链路。其 HTML Artifact
> `1060e037306f4926ab9ad6b94bdc1735`（`q2-java-e2e-report.html`，`42,319 B`）在 Java 与 Python 显式共享
> `AI_AGENT_ARTIFACT_STORAGE_DIR=D:\\JavaStudy\\ai-agent-station-study\\data\\artifact-storage` 后，metadata、preview
> 与流式 download 均为 `200`，download SHA-256 与物理 Artifact 一致。真实浏览器已从该 History 会话打开
> HTML 文件卡，验证 `sandbox="allow-scripts"`、CSP、正文渲染、下载文件名和无 locator 泄露；History 不恢复
> `REPORT_CONTENT_DELTA`，只恢复稳定 `report.progress.v1` 过程和 Artifact 卡。HTML Slides 的 Java Live / Replay
> 与本地翻页交互复核沿用本次纠偏前已验证的同一 Java 适配链路，新的 master 同构 Python Slides 主链已另行真实模型验证。
>
> 真实输出的业务质量、HTML 视觉与 Slides 视觉仍由用户审核，不能以本交接中的协议、文件闭环和自动化验证替代。
>
> 本文件下方保留的是 `add-report-rich-tool` 的历史链路和既有 Java/前端验证记录，若与本更新冲突，以上更新
> 优先。未经用户明确批准，不得自动提交、推送或归档。
>
> 本文只记录 `add-report-rich-tool` 阶段的已验证事实和边界。未经用户明确批准，不得自动提交、推送或归档本次变更。

## 1. 阶段目标与正式链路

本阶段为现有可回放 Agent 调研与交付平台增加正式 `report_tool`。它接受当前 Session / Run 中已登记的文本类
Artifact 作为材料，生成 Markdown、HTML 或 HTML Slides 形式的可交付 Artifact；运行过程既能在 Live 中展示，
也能在 History Replay 中恢复稳定事实与最终文件。

正式职责链：

```text
当前 Run / Session Artifact Ledger
  -> Java ReportInputArtifactResolver（访问、文本类型、预算校验）
  -> Java ReportTool / Report Stream Client
  -> Python Report Runtime（读取、归一化、格式 Prompt、模型流式生成）
  -> Python Artifact Storage（正式 Local / S3-compatible 写入）
  -> Java ReportRuntimeFactService
       -> 通用 Ledger / Rich Runtime Progress
       -> 专属 report_execution / report_execution_input_artifact 投影
       -> ArtifactRuntimeRegistrationService
  -> Live Runtime Event 与 Artifact Delivery
  -> History Replay（稳定事实与最终 Artifact）
```

Report 业务包只承担 Report 请求协议、输入 Artifact 解析、业务 Tool 接入与专属事实协作。通用 Artifact、
Ledger、Replay 与 Live 基础能力保持在各自板块；Report Replay Projector 位于
`domain/ledger/service/replay/rich/report`，不反向把基础设施塞入工具包。

## 2. 已验证的完成事实

### 2.1 数据库与专属执行投影

- 已新增并在真实 MySQL `ai-agent-station` 执行 `docs/sql/report-rich-tool.sql`，创建
  `report_execution` 与 `report_execution_input_artifact`。DDL 包含中文表/字段/索引/外键注释、运行索引、
  输入顺序约束及 `version_no` 乐观锁。
- 已核验两张表使用 `utf8mb4`，并分别正确关联 `tool_invocation_ledger`、`artifact_ledger` 和 Report
  输入 Artifact。专属投影没有报告正文、Prompt、原始模型响应、`storageKey`、`storageRef` 或物理路径字段。
- Java 已具备 Domain 实体、Repository Port、MyBatis PO / DAO / Mapper、MySQL 与内存实现；定向测试覆盖插入、
  查询、状态推进和乐观锁冲突。

### 2.2 Python Report Runtime

- 已提供 `POST /api/v1/rich-tools/report/stream`，支持版本化请求、稳定阶段、正文 delta、终态结果和受控错误。
- 已实现 Markdown、TXT、HTML、CSV 四类输入材料的白名单读取、分段读取、HTML 清洗、CSV 归一化、单文件与总
  上下文预算控制；路径、未知 Artifact、软删除 Artifact、二进制类型和无 locator 输入均被拒绝。
- 已实现 Markdown、HTML、HTML Slides 三种生成分流；HTML / Slides 会清理代码围栏及 `html:` 包装，并在
  正式 Artifact Storage 中写入最终交付文件。`ppt` 在本期语义为 HTML Slides，不产出 `.pptx`。
- 真实模型与真实 MinIO 已验证三种输出均完整经过
  `inputs_resolved -> generation_started -> artifact_created -> completed`：Markdown 收到 13 个 delta，
  HTML 收到 23 个 delta，HTML Slides 收到 52 个 delta。三者最终 MIME / Preview 分别为：

  | 格式 | MIME | Preview Profile |
  | --- | --- | --- |
  | Markdown | `text/markdown` | `markdown/v1` |
  | HTML | `text/html` | `html/v1` |
  | HTML Slides | `text/html+slides` | `html-slides/v1` |

- Python 定向回归命令
  `ai-agent-station-study-tools-python/.venv/Scripts/python.exe -m pytest app/tests/test_report.py -q`
  已通过：10 项通过、0 项失败。

### 2.3 Java Tool、事实、Live 与 Replay

- `report_tool` 已注册为 `rich_report`，统一走现有 Rich Tool 生命周期。输入材料只允许从当前 Session / Run
  的 Artifact Ledger 显式解析；`storageType + storageKey` 仅存在于 Java 到 Python 的私有协议，绝不进入
  Tool Result、Ledger 公开投影、Replay、Runtime DTO 或前端状态。
- `ReportRuntimeFactService` 通过 `RichRuntimeProgressRecordingService` 持久化稳定阶段，并保证先持久化、
  提交后发布；最终 Artifact 经 `ArtifactRuntimeRegistrationService` 登记，专属执行投影随事务推进。
- 成功 observation 仅包含输出格式、Artifact ID、材料数量、受控摘要与读取指引；失败 observation 提供可行动
  的受控错误。报告全文、Prompt、模型原始响应与 locator 不会进入 observation 或 invocation payload。
- 已增加非耐久 `REPORT_CONTENT_DELTA` Runtime Event。每次 Tool 调用限制单帧 4,000 字符、最多 200 个
  chunk、最多 48,000 字符；它不会写入 `runtime_event_ledger`、`report_execution`、Tool Invocation 或 History
  Replay。
- 前端以 `toolInvocationId` 聚合生成中草稿；HTML / Slides delta 始终以纯文本 `<pre>` 呈现，不执行 HTML。
  Run 终态、History 回放替换和连接错误都会清理临时草稿，历史不会伪造正文恢复。
- Report Replay Projector 只投影稳定 `report_stage` 与最终 Artifact，输出 `report.progress.v1`，并对白名单保留
  `phase`、`status`、`outputType`、`fileName`、`artifactId`、`inputArtifactCount`、`acceptedArtifactCount`。
  不兼容历史 payload 降级为安全提示，且不会恢复正文 delta。

### 2.4 Artifact 交付与 HTML / Slides Reader

- Artifact preview contract 已在后端按 `preview.kind + preview.schemaVersion` 明确支持 `markdown/v1`、
  `html/v1`、`html-slides/v1`。Renderer 不依据工具名、MIME、扩展名或动态 JSON 猜测内容形态。
- HTML 与 Slides 前端 Reader 使用 sandbox iframe：`sandbox="allow-scripts"`、
  `referrerPolicy="no-referrer"`，并注入 `default-src 'none'`、`connect-src 'none'` 等 CSP；没有
  `allow-same-origin`、`allow-forms`、`allow-popups`、`allow-top-navigation`。
- 已修复模型输出在完整 HTML 前带 `<think>` / 说明文本时 CSP meta 被插入 body 的问题；现在会从
  `<!doctype html>` 或 `<html>` 截取真正文档，并在有效 `<head>` 中注入 CSP。已移除与 `base-uri 'none'`
  冲突的 `<base href="about:blank">`。
- 真实浏览器验证 HTML 与 Slides 均通过：Artifact metadata 不泄露 locator、隔离 iframe CSP 生效、无 CSP
  控制台错误或失败资源请求；Slides 含多个 `section.slide` 且 `ArrowRight` 本地切页逻辑可用。

### 2.5 真实 Java 端到端闭环

- 已启动并核验真实 MySQL、MinIO、Python、Java 和前端的连通与一致对象存储配置。环境为 MySQL
  `127.0.0.1:3306/ai-agent-station`、MinIO `192.168.100.128:9000`、Python `127.0.0.1:18081`、
  Java `127.0.0.1:8091`、前端 `127.0.0.1:5173`。
- 真实 ReAct 链路已验证：`artifact_save -> 当前 Run Artifact Ledger -> report_tool -> Python SSE -> Report
  stable facts -> REPORT_CONTENT_DELTA Live -> Artifact 注册 -> Tool Result observation -> History Replay`。
- Markdown 成功闭环 Run：`e2f68778-7f1a-4230-aaf6-584bb4c584d6`，输出 Artifact：
  `49a939c7f8cd48c8b5ec52c81666ad17`。metadata、preview、download 均为 200；Live 收到 9 条 delta，
  Replay 不含 delta 与 locator。
- HTML 成功闭环 Run：`7a7d1b30-1047-4537-ba61-725a7c929673`，输出 Artifact：
  `c0bdc9e5d0654255b556d5b08b160d45`，MIME 为 `text/html`、Preview 为 `html/v1`，Live 收到 21 条 delta。
- HTML Slides 成功闭环 Run：`caadbe83-1f25-48f7-a016-4742d294cf62`，输出 Artifact：
  `c4da3c586bbe48e99058f40da9dbc3ee`，MIME 为 `text/html+slides`、Preview 为 `html-slides/v1`，Live
  收到 49 条 delta；真实内容含 `section.slide`、键盘逻辑和下一页/上一页逻辑。
- Markdown Run 曾出现一次上游模型临时请求失败，随后 ReAct 根据失败 observation 成功重试。这证明失败不会被
  伪造为成功，且 observation 足以支持下一步决策；不是 Java/Python 协议、Artifact 或 Replay 故障。

### 2.6 最终回归、构建与静态检查

- Java 定向 Maven 回归：21 项通过、0 失败、0 跳过。其中 Case 模块
  `RuntimeEventSessionRegistryTest` 4 项，App 模块 Report / Artifact 定向测试 17 项；8 个 Maven 模块均为
  `BUILD SUCCESS`。
- 本期还完成过八模块 `mvn -s .mvn-temp-settings.xml -pl ai-agent-station-study-app -am package -DskipTests`，
  结果为 `BUILD SUCCESS`。
- 前端定向 Vitest：4 个文件、26 项通过、0 失败，覆盖 Runtime reducer、SSE gateway、Report Live 草稿与
  sandbox HTML Renderer。
- `npm run build` 与 `npm run lint` 均通过。Vite 仅提示产物主 chunk 约 502 kB，属于既有体积提示，不影响
  本期功能或安全验收。

## 3. 本阶段尚未完成任务及完成条件

本阶段实现、真实验收与回归任务均已完成，没有隐藏的功能待办。当前剩余的是用户拥有的版本控制与审核决策，
不是未实现功能：

- 用户审核本交接中列出的完成事实、代码职责边界与真实效果。
- 经用户明确批准后，才可创建提交、推送分支，并按用户意愿归档或同步 OpenSpec 变更。

## 4. 执行中发现但不属于本阶段的问题

- 前端生产构建仍提示主 bundle 约 502 kB。未来可独立评估 code splitting，但它没有导致本次 Report 的
  功能、测试、隔离预览或交付失败，不能混入本期功能范围。
- Python Artifact Storage 的生产配置仍以环境变量覆盖为主，尚未完全收口到 YAML；本次通过进程环境使
  Java / Python / MinIO 配置一致，未扩大到项目级配置治理。该项目级事项已在
  `docs/project-packaging-review-context.md` 中记录。
- 当前成功 Report Run 的 History Replay 返回 `dataIncomplete=true`，原因是早期通用 Replay 没有保存前两次
  ToolAsk LLM 的可展示文本，因而按既有安全策略投影为“历史记录未保存可展示的模型文本”。Report 的四个稳定
  阶段、Tool Result、Artifact 与最终 Run 均已存在，且没有正文 delta 或 locator 泄露；是否调整该通用旧账本
  的 `dataIncomplete` 语义属于独立 Replay 演进，不在本次 master 核心纠偏范围内。
- 当前 `ppt` 明确定义为可交互的 HTML Slides Artifact，而不是二进制 `.pptx`；这是本期边界，不是缺陷。

## 5. 已修复且不应重复挂账的中间故障

- `ReportContentDeltaPayload` 曾错误使用 Spring `StringUtils.isAnyBlank`；已改为 `hasText` 与显式校验。
- 运行身份读取曾因泛型推断产生 `ClassCastException`；已改为先读取 `Object` 再 `String.valueOf`。
- Report 稳定阶段 sequence 曾只判断递增；现已要求连续递增。
- Python 上游 OpenAI-compatible SSE 的 role-only 首帧和空 `choices` usage 帧曾被误判为协议错误；均已兼容。
- HTML Renderer 对无 `<head>` 的完整文档、以及带模型前缀文本的完整文档会使 CSP meta 落在 body；已修复。
- `<base href="about:blank">` 与 CSP `base-uri 'none'` 的浏览器冲突已移除，不再产生该 console error。
- Session History 一度返回 404，根因是 PowerShell 中 `$sessionId?limit` 被错误当作变量名；改用
  `${sessionId}?limit=100` 后历史 API 返回 200。这不是产品链路缺失，不应作为后续问题挂账。

## 6. 当前用户审核停点

1. 重点审核 `report` 业务包、通用 Artifact / Ledger / Replay / Live 板块的职责边界，以及 Report Replay
   Projector 的目录和注册方式。
2. 核对输出 Artifact、Live delta 和 History Replay 不含报告正文、Prompt、模型原始响应、`storageKey`、
   `storageRef` 或物理路径。
3. 核对 HTML / Slides Reader 的 `preview.kind + preview.schemaVersion` contract 与 sandbox / CSP 安全边界。
4. 用户确认后，再由用户决定提交、推送与 OpenSpec 归档；在此之前维持当前工作区和运行服务，不自动变更。
