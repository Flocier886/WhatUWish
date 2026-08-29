## 1. 约束核对与数据库专属投影

- [x] 1.1 核对隔壁 `ai-agent-master` Report 使用的 `report.py`、`report.yaml`、HTML 清洗工具及文件头/来源，记录可复用的格式分流、Prompt、上下文截断和流式生成职责，明确不迁入 URL 文件访问、全文落库和前端直渲染路径。
- [x] 1.2 新建 `docs/sql/report-rich-tool.sql`，使用带中文注释的幂等 DDL 创建 `report_execution`、`report_execution_input_artifact`、唯一键、运行索引、输入顺序约束和关联 `tool_invocation_ledger`/`artifact_ledger` 的外键；在目标 MySQL 预检字符集、索引、外键和每个字段/表注释。
- [x] 1.3 在 Domain 建立 Report 执行实体、输入关联模型和 Repository Port，明确一对一 Tool Invocation、输入去重有序关系、输出 Artifact、状态推进、乐观锁与受控错误字段，不增加报告正文或 Artifact locator 字段。
- [x] 1.4 参照 DeepSearch 的 MyBatis/内存实现，补齐 Report Execution 与输入关联的 PO、DAO、XML Mapper、MySQL Repository、Memory Repository 和对应装配，验证插入、查询、更新和乐观锁冲突行为。

## 2. Python Report 服务与受控 Artifact 输入

- [x] 2.1 在 Python Tool Service 新增 `report-runtime` YAML 配置段及本地覆盖/环境覆盖读取，定义模型、超时、重试、输入总量、单文件、输出、delta 聚合和 Artifact 内容预算，配置与凭证不得进入 Java 请求或运行事实。
- [x] 2.2 新增 `app/report` 业务模块及 `/api/v1/rich-tools/report/stream` 路由，定义版本化请求、内部输入 Artifact 描述符、稳定阶段 SSE、正文 delta、终态结果和受控错误协议；为 Report 请求校验提供不回显内部字段的错误响应。
- [x] 2.3 基于现有 Python Artifact Storage Backend 实现 Report 输入材料读取、文本类型白名单、分段读取、Markdown/TXT/HTML/CSV 归一化、单文件与总上下文预算截断，并产出受控的材料统计和限制信息。
- [x] 2.4 参考 master 的 Report 核心逻辑和 Prompt，新建 Markdown、HTML、HTML Slides 三类格式生成器，复用现有 Python 模型流式客户端，清洗 HTML/Slides 代码围栏与包装，并在生成期间按预算聚合正文 delta。
- [x] 2.5 将最终 Markdown、HTML、HTML Slides 内容通过正式 Artifact Storage 写入，构建完整 output Artifact Descriptor、受控终态摘要与失败结果；确保 descriptor 只在 Java 内部协议中携带存储定位。
- [x] 2.6 为 Python Report 补齐请求校验、材料预算、格式 Prompt 选择、HTML 清洗、delta 聚合、Artifact 写入、终态错误与内部字段不泄露的定向测试。

## 3. Java Report Rich Tool 接入与稳定事实

- [x] 3.1 在 `domain/agent/runtime/agent/tool/rich/report` 新增 Report Start Request、Stream Client、SSE 事件/终态读取模型和 HTTP Client，严格校验协议版本、执行身份、稳定阶段序号、chunk 序号、终态唯一性和受控错误响应。
- [x] 3.2 实现 Report 输入 Artifact 解析服务：从当前 Session/Run 的 Artifact Ledger 解析显式 `inputArtifactIds`，校验可访问输出 Artifact、文本类型和读取预算，再构造仅传往 Python 的内部 storage descriptor；拒绝路径、软删除、未知 ID 和二进制输入。
- [x] 3.3 实现 `report_tool` 并按现有 RichToolRunner/DeepSearch 生命周期建立同一 Tool Invocation、创建 Report Execution 和输入关联，再调用 Python Stream Client；将工具配置、参数 schema、说明和 Python endpoint 接入 Agent Catalog。
- [x] 3.4 实现 Report Runtime Fact Service：稳定阶段必须通过 `RichRuntimeProgressRecordingService` 持久化并提交后发布，终态 Artifact 必须通过 `ArtifactRuntimeRegistrationService` 登记，专属执行投影按事务推进；Report 业务包不得直接写通用 Event/Artifact Ledger 或直接发布 Artifact Event。
- [x] 3.5 组装 Report 终态 ReAct observation 和受控 ToolExecutionResult，包含输出 Artifact ID、格式、摘要、材料限制和读取指引；失败时返回可行动的受控错误，报告全文、Prompt、locator 和原始 Python 响应不得进入 Tool Result 或 invocation payload。
- [x] 3.6 在 `ledger/service/replay/rich/report` 新增 Report Replay Projector，按 Report 事实类型投影稳定阶段、工具终态和 Artifact，注册至通用 Rich Runtime Replay Registry，并保证工具包不承载 Ledger/Replay/Artifact 基础实现。
- [x] 3.7 为 Java Report Stream Client、输入解析、Fact Service、Artifact 登记、幂等/顺序冲突、终态 observation、专属投影和 Replay 增加定向单元/集成测试。

## 4. 非耐久 Report 内容流与 Live 状态

- [x] 4.1 在 Domain Runtime Event 合同新增 `REPORT_CONTENT_DELTA` 及版本化 payload，定义工具调用归属、输出类型、单调 chunk 序号和受限文本字段；更新 Runtime Event Draft、Session Registry 和 API 映射，使其不套用 `TOOL_PROGRESS` 的持久化事实 ID/去重规则。
- [x] 4.2 在 Java Report Stream 消费链中将合法 delta 以当前 Run 的非耐久 Live Event 发布，实施单帧、发送频率和总保留预算；验证 delta 不写入 `runtime_event_ledger`、`report_execution`、Tool Invocation 或 Replay。
- [x] 4.3 扩展前端 Runtime Event 类型、reducer 和 Run 状态，按 `toolInvocationId` 维护 Live Report 草稿、chunk 去重和大小上限；在 Report 终态、Run 回放替换或连接中断后清除/停止该临时状态，不伪造历史正文。
- [x] 4.4 新增 Report Live 生成展示组件与受控 presentation 适配，Markdown、HTML、Slides 生成中的正文统一按纯文本展示；接入运行过程区和工作台，不为 DeepSearch 增加特判或破坏既有 RuntimeOperation 聚合。
- [x] 4.5 为 Java Runtime Event、前端 reducer、断线 History 回补、delta 去重/上限、HTML 增量不执行和 Replay 不含 delta 增加定向测试。

## 5. Artifact HTML 与 HTML Slides 阅读体验

- [x] 5.1 扩展 Artifact Runtime Descriptor/metadata、Preview Policy 和 Delivery Mapper，支持受控的 `html/v1`、`html-slides/v1` preview profile 白名单、格式/大小/访问状态校验及 Live/Replay/metadata 的一致投影；保持前端只消费 descriptor，不根据工具、MIME、扩展名猜测内容形态。
- [x] 5.2 扩展 Artifact Content Access/preview API，使已授权且满足预算的 HTML/Slides Artifact 能按需读取，错误、软删除、不可用和超预算继续遵循现有受控状态且不暴露 locator。
- [x] 5.3 在前端 Artifact Renderer Registry 注册 HTML 与 HTML Slides Renderer，使用 sandbox iframe、CSP/资源白名单和安全属性隔离主应用；Slides 保留经过批准的切页、图表等必要交互，未知 descriptor 降级为不可预览/下载。
- [x] 5.4 补齐 Artifact Preview Policy、Content API、Live/Replay DTO 白名单、Renderer Registry、iframe sandbox、HTML/Slides 交互和内部字段不泄露的后端/前端测试。

## 6. 端到端验收与交接

- [x] 6.1 在真实 MySQL 执行 Report SQL 后，启动 Java、Python、MinIO 和前端，核验 Java/Python Local Root 或 MinIO endpoint、bucket、prefix 一致。
- [x] 6.2 完成 Markdown 真实 Report 验收：可访问输入 Artifact -> `inputs_resolved`/`generation_started` -> Live delta -> output Artifact -> 下载/预览 -> ReAct 终态 observation -> History Replay。
- [x] 6.3 完成 HTML 与 HTML Slides 真实 Report 验收：终态文件可安全预览、必要 Slides 交互可用、前端无内部 locator/正文泄露，断线与历史仅恢复稳定事实和最终 Artifact。
- [x] 6.4 运行 Python、Java、前端定向回归及相关 build/lint，记录命令、结果、环境依赖和任何既有非本期阻塞项。
- [x] 6.5 更新 `docs/report-rich-tool-release-handoff.md`，分别记录已验证完成事实、本阶段未完成任务及完成条件、执行中发现但不属于本阶段的问题、已修复且不应重复挂账的中间故障；完成后执行 OpenSpec 严格校验与 `git diff --check`。
