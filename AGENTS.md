# Agent Collaboration Notes

当前功能拓展大阶段的方向入口是 `docs/user-material-workflow-master-alignment-roadmap.md` 第 0 节（2026-11-04 后续开发顺序）。第一包、第二包与会话工作区修正的实施和代表性验证已记录，分别从 `docs/conversation-files-first-package-handoff.md`、`docs/conversation-material-reading-and-dataprep-handoff.md`、`docs/session-workspace-lifecycle-handoff.md` 核对；任务进度不等于用户最终验收。3A 请从 `docs/controlled-code-execution-3a-handoff.md` 和 `openspec/changes/archive/2026-11-26-add-controlled-code-execution-3a/tasks.md` 继续，实施任务 10/10，用户最终验收与生产部署策略尚待确认。后续按总路线的小阶段顺序分别立项；以下较早记录须结合专题交接与当前 Git 状态核对。

2026-11-27 OpenSpec 归档已完成：57 个变更进入 `openspec/changes/archive/`（含 2 个废弃归档），`openspec/specs/` 已建立 77 份 canonical 规格（`openspec validate --specs --strict` 全部通过）。仍留在 `openspec/changes/` 的 23 个变更、归档方式与依赖阻塞原因见 `docs/openspec-archive-handoff.md`。**补功能前先查 `docs/deferred-backlog.md`**：它汇总了各变更明确延后的能力、生产化前提和已被后续变更覆盖的 Non-Goals。归档变更的 proposal/design 仍完整保留，检索方法见该文档第 5 节。

2026-11-27 结构整理已完成三轮 Java 整理与第一轮 Python 整理。第一轮（`62382da`、`25ddad0`、`b55479a`）清理根目录临时产物与空包；第二轮（`c45b924`、`b7e73d3`、`f900a78`、`8bc5c0a`、`ab68d97`、`92ecee0`）把 `adapter-host`/`browser-extension` 提升到仓库根目录、Java 私密配置收敛到 `src/main/resources` 的各环境 `application-<profile>.yml`、仓储适配器去掉 `Mysql` 前缀并按 `adapter/repository/mysql`、`adapter/repository/inmemory` 分组、`artifact` 按 port/adapter/service/config 分层、`@Configuration` 集中到 `WhatUWish-app` 的 `com.flocier.config`（`ReactorConfig` 因被 domain 直接注入而保留）；第三轮（`f5c41c0`）把跨层共享异常与纯枚举收敛到 `types`，删除无引用的 `AppException`，types 依赖只保留 spring-boot + lombok，领域模型和业务语义枚举仍留在 domain。Python 侧（`c616c73`）把 `WhatUWish-tools-python/app` 收敛为 `api/`（HTTP/SSE 入口）、`runtime/`（跨工具运行时）、`tool/`（工具内核层）、`tests/`：所有工具族移入 `tool/`，短工具与网页能力拆为 `tool/web`、`tool/artifact`，DeepSearch/Report/Image/Docgen/Material/CodeExecution 各自按职责拆子包；`web_fetch` 不再依赖 DeepSearch 的 writer，通用 OpenAI-compatible 一次性调用下沉到 `runtime/llm.py`；删除无引用的 `tool-summary.txt`，合并 `observation.py` 与 `search_provider_adapters.py`；随后（`efe15c5`）把 `runtime/artifact_storage.py` 按 models/settings/port/paths/backends/runtime 拆入 `runtime/artifact` 包，由包级 `__init__` 固定公共契约，并补齐关键对象与方法的中文注释。`pytest app/tests` 204 passed / 13 skipped，真实启动 `/api/v1/health` 返回 200。随后第四轮（`4ad595b`）整理 case 层：图片工作台从 `case/imagegeneration/workbench` 拆为 domain `agent/image`（模型/策略/执行投影/Artifact/历史）与 case `agent/image`（命令与视图映射），浏览器应用服务从 domain 迁回 case，Runtime Event SSE 适配器迁到 trigger，并删除 case 内 Emitter 订阅与无引用的流类。第五轮（`650a337`）继续按用例拆分 case：`runtimeevent` 根包收敛为 `live`（作用域、订阅注册表、发布适配）与 `history`，`RuntimeAgentCatalog`/`RuntimeAgentDescriptor` 移入 `catalog`、`RuntimeAgentExecutionService` 移入 `execute`；`stream` 包收敛 `RuntimeEventStatusPrinter` 与 `StreamAgentResultWriter`；`ConversationFilePolicy` 下沉 domain，case 只保留上传/选择/存取编排；image mapper 归入 `mapper` 子包。验证：隔离暂存树 Java 编译通过、定向测试 63 passed，前端 build+vitest 174 passed，Python 204 passed / 13 skipped，OpenSpec 101 passed。随后（`b2eb595`）把 `RuntimeHistoryQueryService` 的回放事件组装、桌面接管与输入文件合并拆入 `RuntimeHistoryReplayAssembler`，查询入口只保留会话/Run 查询与归属校验。第六轮（`22cabdb`–`75e6fda`）整理 domain：删除脱线的旧 RAG Advisor 链路，压平 `runtime/llm`，按能力收敛出 `agent.rag`/`agent.execute`/`agent.file`/`agent.artifact`/`agent.ledger`，并把 `runtime/tool`、`runtime/memory`、`runtime/artifact` 按职责拆分；材料工具改为构造注入持久化协作者，移除无调用方的 LLM 直连分支。验证以 `mvn -o -q -DskipTests test-compile` 和 278 项可复现定向回归为准，真实 E2E/评测仍等各窗口完成后统一进行。其余 `trigger`、`types` 与遗留分层债务按用户后续指导再动；进度与既有问题见 `docs/phase4-structure-cleanup-handoff.md` 第 6、7、8 节。

本文件用于给新的 Codex 窗口提供项目级协作约定。执行具体功能前，请先阅读相关需求文档，尤其是当前版本交接文档：

- `docs/post-memory-development-roadmap.md`（2026-10-21 用户确认的新窗口继续入口：memory 阶段完成，后续先做 DeepSearch 分支信息处理与 writer 减负，再优先移植新版 master 的新工具；以下旧阶段状态应结合各后续交接核对，不得反推尚未提交或重做已完成能力）
- `docs/frontend-ledger-output-handoff.md`
- `docs/ledger-memory-artifact-upgrade-handoff.md`
- `docs/rich-tool-runtime-release-handoff.md`
- `docs/artifact-content-access-release-handoff.md`
- `docs/artifact-renderer-experience-release-handoff.md`
- `docs/artifact-object-storage-runtime-release-handoff.md`
- `docs/image-generation-rich-tool-release-handoff.md`
- `docs/rich-tool-fast-follow-intent.md`（后续 Report / 生图工具的非承诺性意向记录）
- `docs/project-packaging-review-context.md`（源码梳理、项目包装与面试准备的长期上下文）

## 通用约定

- 默认使用中文生成规格、计划、任务、说明和代码注释，除非现有文件或外部协议明确要求英文。
- 优先保持改动轻量、聚焦、高质量。不要为了显得完整而盲目新增对象、链路或抽象。
- 允许做必要的“减法”：如果已有 demo 级代码职责混乱、重复或阻碍正式化设计，可以在说明理由后清洗、合并或删除。
- 参考项目以完整新版 `D:\JavaStudy\ai-agent-master-02\ai-agent-master` 为准，旧 `ai-agent-master` 曾混合新旧版本。理解职责和流程后，优先搬用适用的代码、参数和完整 prompt，再按本项目做必要适配；用户明确允许直接复用，不要求从零实现。
- 工具层是 agent 能力的一部分，不是测试辅助层。Java 工具和 Python 工具都要按正式运行时能力开发。
- ReAct 决策依赖模型实际可见的 observation/context。工具返回不能只给“成功/失败”这类空泛文本，必须保留能支持下一步决策的关键信息。
- ledger、memory、artifact、observation/context 的职责必须清晰分离，避免把数据库记录、运行时产物和 LLM 可见上下文混在一起。
- 每个阶段的交接文档必须分开记录四类状态：已经验证的完成事实、属于本阶段但尚未完成的任务及完成条件、执行中发现但不属于本阶段解决范围的问题、已经修复且不应重复挂账的中间故障。未经用户审核或缺少验收证据的事项不得只因代码已写完就标记完成；窗口切换时必须以该清单继续，不能遗漏或用笼统“后续优化”掩盖。

## 前端展示演进原则

- 前端与运行输出不应止步于通用日志式展示。长期目标是在不牺牲运行事实完整性、可回放性和安全边界的前提下，让用户清晰、自然地理解 Agent 的过程、结果和产物；展示层应随实际能力逐步达到丰富而不杂乱的产品体验。
- 后端的 ledger、runtime fact 和 artifact 仍是权威模型；面向前端的 Runtime Event / Replay DTO 是由后端拥有的展示投影协议，而不是为某一版 mock UI 反向定制的数据结构。前端只消费稳定 API / SSE，不直接读取数据库或 artifact storage。
- 需要专属展示时，优先由后端在展示投影层提供版本化、限长且安全的 `presentation.kind` / `presentation.data` 等契约，再由前端按内容形态渲染（如搜索列表、表格、图片、HTML、文件、JSON、Markdown）。仅当某个工具或产品能力具有稳定数据契约和明确产品价值时，才增加专属适配器；不要让前端到处依据工具名猜测动态结果 JSON，也不要为每个工具、skill 或模型预先制造专属 Renderer。
- Rich Tool 过程展示与 Artifact 文件内容展示使用不同合同：前者由 `presentation.kind + presentationSchemaVersion` 驱动，后者只由 `preview.kind + preview.schemaVersion` 驱动。Artifact Renderer 不得读取工具名、MIME、扩展名、Rich presentation 或动态 JSON 猜测内容形态。

## 当前已完成背景

- skill 板块已升级为 master-style skill runtime。
- ledger / memory / artifact 正式化升级已完成，并已经过真实 ReAct 跨 Run artifact 闭环验证。
- 默认 skill 使用链路是 `skills_search`、`skill_view`、`workspace_list/glob/grep/read/write/edit` 与 `bash`。原六个专属入口与 `skill_execute_tool` 子空间执行链路已在 2026-11-26 的第一刀清理中从代码与配置删除，不再保留兼容路径；历史迁移证据见 `docs/skill-runtime-migration-handoff.md`，本次删除与验证记录见 `docs/cleanup-refactor-roadmap.md`。
- Python 工具只保留 `web_search`、`web_fetch`、`artifact_save`、`artifact_read`；早期 `directory_list`、`file_search`、`file_read`、`file_write`、`json_extract`、`skill_script_runner` 已删除。
- Java/Python 工具 observation 已做过一轮质量修复，后续改 ledger/memory/artifact 时不能破坏这条经验：LLM 能看到什么，比数据库完整保存什么更直接影响 agent 行为。

## 当前开发阶段

当前分支是用户创建的 `261024-flocier-user-material-workflow`；首包 OpenSpec 变更已推进到 22/22，本机数据库迁移与真实验收证据见首包交接。用户最终验收仍以交接记录为准；提交与推送状态以 Git 为准，尚未归档。以下旧阶段条目是各专题在记录时的事实或待办，不得仅因本分支启动而反推其审核、提交、推送或归档状态；以新路线文档和各专题最新交接分别核对。

- 首个 Rich Tool 大阶段已完成：独立 Python DeepSearch、Java 专属执行投影、通用 Rich Runtime Event、Live SSE、History Replay、首批 DeepSearch 前端展示和 Artifact Runtime 安全收口均已具备。完整范围、数据库部署前提、验证结果和未完成边界以 `docs/rich-tool-runtime-release-handoff.md` 为准。
- “Artifact 文件服务、交付体验与运行过程 UI 产品化”的第一个小阶段已完成：后端拥有的 metadata / Markdown preview / 流式 download、存储 Port 与 Local Adapter、Live/final/Replay 统一交付投影、前端文件卡片、软删除降级和真实端到端验收均已具备。以 `docs/artifact-content-access-release-handoff.md` 为当前权威交接。
- 第二个小阶段“Artifact Renderer 与交付区阅读体验产品化”已完成：后端版本化 `markdown/v1` 预览描述、统一预览策略、前端 Content Gateway、请求状态机、精确版本 Registry、独立 Reader、安全 Markdown 长文排版和真实软删除末态验收均已具备。以 `docs/artifact-renderer-experience-release-handoff.md` 为当前权威交接。
- 第三个小阶段“Artifact 对象存储运行时与历史迁移”已完成实现、定向回归、前端全量回归和真实 MinIO/Reader 验证，当前等待用户最终验收与提交批准；尚未提交、推送、归档或进入下一阶段。审查范围、真实验证事实和不得隐藏的已知问题以 `docs/artifact-object-storage-runtime-release-handoff.md` 为准。
- 图片生成 Rich Tool 阶段已完成实现、定向回归和真实 Agent/工作台验收：Agent 文生图、工作台文生图、单参考图编辑、遮罩编辑、Artifact `image/v1` Reader/download、Live/History Replay、客户端断开后回放以及物理不可用降级均有证据；当前等待用户代码审核与提交批准。上游能力矩阵、真实验收标识、未验证分支和已修复中间故障以 `docs/image-generation-rich-tool-release-handoff.md` 为准，未经批准不得提交、推送或归档。
- 历史阶段记录：此前曾要求等待第三阶段代码审核、用户验收和批准；当前首包以本次用户指令和首包交接为准。多用户/租户治理、用户删除 UI、统一运行过程 UI 与第二个 Rich Tool 应分别立项，禁止恢复 Java 通过 `artifact_read` 读取正文充当用户预览的旧方案。
- 开始开发前必须阅读 `docs/frontend-ledger-output-handoff.md`、`docs/deepsearch-rich-python-stage-handoff.md` 和新的总交接文档；如需新增 API、SSE 事件或前端状态模型，应先审计已有 `AutoAgentExecuteResultEntity`、`ResponseBodyEmitter`、Execution Replay/Ledger Read 服务及其调用入口，再制定新的 OpenSpec 变更。
- 前端只消费后端拥有的 Runtime Event / Replay 与文件服务 API，不得直接读取数据库、Artifact 本地 storage、`storageKey`、`storageRef` 或 Artifact 正文。新增 Rich Tool 时坚持“专属业务投影表 + 通用运行事实账本 + Artifact Ledger + 受控展示投影”的分层，不为动态阶段恢复 `stages_json` 权威字段。
- ledger 的远期演进（内部模型诊断 trace、长期记忆/RAG、多租户文件治理等）不属于当前版本，见 `docs/ledger-long-horizon-evolution.md`、`docs/ledger-artifact-follow-up.md` 与总交接文档。
