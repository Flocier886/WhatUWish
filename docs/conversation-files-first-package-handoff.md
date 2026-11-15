# 第一包用户文件工作流：功能接入交接

> 2026-11-14 当前规则更新：本地单用户阶段不使用浏览器文件会话令牌进行授权。历史列表包含文件会话，历史详情、Run Replay、继续对话及文件入口均可按 sessionId 使用；文件读取仍校验 fileId 属于该 sessionId。`dev` 后端默认只监听 `127.0.0.1`。下文 2026-10-28 的“错误令牌 403”等内容是当时验证事实，不代表当前行为。正式多用户阶段须按用户身份做会话归属校验，不能把 sessionId 当作多用户授权凭据。

## 2026-11-14 单用户会话恢复修复

- 已验证完成事实：更新后的本机 8092 后端无需令牌便在最近会话列表找到 `cc028060-cd21-4308-a952-60a0762f1e23`；会话详情及 Run `9fcaa584-64f8-4ad7-96b3-ca7825511e70` 均返回 HTTP 200、`COMPLETED` 和 45 条 Replay 事件。新建会话响应只含 sessionId，不再签发 token。指向 8092 的 5174 前端用独立 Edge 从侧栏点击该会话，实际渲染 1 个 Run、1 份最终回答、0 个授权错误。Java 历史服务 7 项、文件服务与 GenUI 导出 10 项定向测试通过；前端相关定向测试、构建、改动文件 ESLint 和 Playwright 用例收集通过。
- 本轮未完成条件：用户原本从 IDE 启动的 8091 仍是旧 JVM，原 5173 页面连接旧后端；需要重启 IDE Java 进程后该入口才使用新规则。用户最终验收尚待确认。
- 阶段外问题：多用户登录和按 userId 校验会话归属仍须独立实现；现有数据库的 token_hash/expires_at 只保留兼容占位，不参与授权。单用户开发服务必须只监听本机，不可直接作为对外部署配置。
- 已修复中间故障：先前用 sessionStorage/localStorage 保存令牌的补丁无法恢复已丢令牌的旧会话；本次已移除令牌签发、传递和授权依赖。会话详情加载曾把旧默认会话插到侧栏顶部，现按更新时间重新排序并有回归测试。

记录日期：2026-10-24。分支：`261024-flocier-user-material-workflow`。变更：`align-master-conversation-files-and-workspace`。任务表为 22/22；此数字表示实现和定向测试进度，不表示用户验收。提交与推送状态以 Git 为准；未正式部署或归档，仅本机开发库执行了迁移。

## 2026-10-28 真实环境验证补记（覆盖下方旧测试状态）

- 本机 `ai-agent-station` 开发库已执行 `docs/sql/conversation-files.sql`。核对 `conversation_file_session`（5 字段）与 `conversation_file`（11 字段）均有中文表注释、全部字段中文注释及预期索引；此前 MySQL 1045 是测试脚本读取 Windows 配置时把回车带入密码，修正读取后连接正常。
- 真实 S3/MinIO HTTP：签发会话、同名不同字节的两份文本上传、二进制上传/原字节下载、列表/元数据、错误令牌 403、跨会话 404、空文件 409、超限 413、移除后下载及选用 409 均已验证；无令牌的旧纯文本 Run 仍为 HTTP 200 并正常完成。真实 Agent Run `b26b1641-0eb7-47a0-a041-9b5c61d53757` 使用两份同名输入，workspace_list/grep/read 返回实际内容，workspace_write/register 生成 `summary.txt`；输出 Artifact `b81778e4-cd5e-36b4-bea2-aceff2f1c80e` 的 metadata、preview 和 download 均可用，刷新后 Replay 保留两个有序 input 和一个 output，无令牌查询受控 Run 为 403，成功后工作区为空。
- 真实 Local HTTP（独立 8092 进程）：PDF、PNG、XLSX 上传与下载 SHA-256 相同；Run `f9d6150c-a3f9-4465-9499-9f2507724362` 中 Agent 的 workspace_list 看到三个互不覆盖的输入路径，Replay 保留三条 input，结束后工作区为空。这个验证证明原字节可存储、物化和定位，不代表当前工具已能解析这些二进制内容。
- 失败与重试：故意将一份测试文件的数据库摘要改错后，Run `6b8278a2-3a4c-4b23-a150-6eb3b18b3ae4` 在物化阶段失败、没有可用 input 事件，工作区为空；恢复原摘要后，重新发送成功。只改动本轮创建的测试文件记录，验证后已恢复。上传中断与元数据保存失败的故障注入测试均通过；本轮测试会话数据库名额计数与未移除文件数一致（2=2）；数据库层并发预留测试 24 次请求、限额 1，仅 1 次成功，测试记录已删除。
- 定向 Java 测试 22 项通过，另加 1 项执行线程中断清理测试通过，Python Artifact Storage/Read 定向测试 16 项通过（使用项目 `.venv`，Local 显式环境配置），前端 `npm run build` 通过、27 文件 129 用例通过，`git diff --check` 通过。为适配现有 Maven 不保留参数名的构建方式，ConversationFileController 的路径变量已显式命名；HTTP 测试发现并修复此问题。Python 的缺少 S3 配置测试已隔离本机 `application.local.yaml`，避免本机有效 MinIO 凭据掩盖缺参条件。
- 尚未覆盖：符号链接防逃逸 JUnit 用例实际通过且 surefire 记录 0 skipped；本轮未另行做 HTTP 符号链接攻击；成功和物化失败的清理已真实验证；客户端 SSE 断开后 Run 仍完成、登记产物并清理工作区，且执行线程中断后清理另有定向测试证据；目前没有对外取消 Run 的 API；Java 端 Local/S3 已分别通过 HTTP，Python 端相关定向测试通过，桌面和移动视口 Chrome 的 Playwright 真实上传→选用→Run→输出 Artifact→刷新回放→输入预览各通过 1 项；第一次运行暴露刷新后跳回默认会话，修复后重跑通过。首包任务 `4.5` 和 `5.3` 均已完成并勾选；任务表 22/22，但仍待用户审核与验收。

## 已验证的完成事实

- 文件会话由服务端签发随机令牌，上传、列表、元数据、预览、下载、软移除和带文件的 Run 均校验会话令牌；旧纯文本会话保持兼容，但不能凭旧 sessionId 获得文件权限。浏览器只提交有序 fileId，后端重新解析 READY、归属和内容状态。上传内容按字节数、哈希、类型签名和配置上限检查；Local/S3 复用既有 Artifact Content Port。
- Run 先物化选中文件，再登记有序 input Artifact 与 `INPUT_FILE` 事件；Agent 当前轮消息含实际可读的相对路径。工作区按 Run 隔离，输入位于 `inputs/`、生成文件只能写 `outputs/`，显式 `workspace_register` 后才成为 output Artifact。成功/失败执行的 finally 清理工作区。
- `workspace_list/glob/grep/read/write/edit/register` 已接工具集合。读文件有行数和字符上限、续读位置，同一 Run 内重复读取未变化的同范围内容返回 unchanged；超长单行明确拒绝，二进制不得当文本读取；edit 要求先读、文件未变化、默认唯一匹配。搜索报告截断和跳过文件数。符号链接与父路径逃逸、输入覆盖均被拒绝。
- Live 与 Replay 有输入事件及顺序；文件会话不进入公开历史列表，详情要求令牌，包括尚未选用文件的受控会话。输入内容走独立会话文件 API，输出内容仍走 Artifact API。通过 `preview.kind/schemaVersion` 的安全图片在输入消息和输出文件处可直接看到；Markdown、文本与受控 HTML 仍可在 Reader 阅读。无效类型或内容降级为下载，不凭扩展名内联工作区产物。
- Java 定向测试通过：`ConversationFileServiceTest`、`ConversationRunInputRecorderTest`、`RunWorkspaceServiceTest`、`WorkspaceArtifactRegistrationServiceTest`、`RuntimeHistoryQueryServiceTest`、`ReActAgentMessageContextTest`、`ArtifactPreviewPolicyTest`。前端 `npm run build` 和 `npm test -- --run` 通过（27 个文件、129 个测试）；本包改动的前端文件单独 ESLint 通过。`git diff --check` 通过。已由 2026-10-28 真实验证补记覆盖。

## 首包验证状态与未完成条件

- `2.5`：已于 2026-10-28 完成并勾选；中断/元数据失败故障注入、Local/S3 原字节及数据库并发预留结果见上方补记。
- `4.5`：已于 2026-10-28 完成并勾选；文本工具、二进制保真、同名文件、登记及成功/失败清理已验证。`ReactWorkspaceInterruptionTest` 另以真实执行策略和工作区注入线程中断，验证 `finally` 清理；客户端 SSE 断开后 Run 继续完成的事实单独记录。
- `5.3`：已于 2026-10-28 完成并勾选；Java/Python/前端回归、Local/S3、真实 Agent 与桌面/移动视口浏览器闭环证据见上方。
- 新库使用 `docs/sql/conversation-files.sql`；若已有早期 `conversation_file_session` 表，先人工核对 schema，再执行一次 `docs/sql/conversation-files-upgrade-active-count.sql`。`CREATE TABLE IF NOT EXISTS` 不会补列。本机开发库已部署 SQL，其他环境仍需迁移。

## 阶段外问题

- 文档深度解析、表格清洗、OCR 和 code_interpreter 属后续能力包。当前 `workspace_read` 只处理 UTF-8 文本；图片可安全交付，但尚无 master 的多模态 `workspace_read` 观察。Run 工作区在结束后清理，因此 master 的跨 Run 读取状态与会话共享可写工作区不在本包沿用。
- 真实用户身份、多租户治理和长期文件保留策略仍需独立设计。当前开发环境只有一个用户，浏览器不再持有会话令牌；后续正式上线前必须以登录用户身份约束会话、文件与 Run，而不是恢复旧的每会话令牌。
- 前端全量 `npm run lint` 仍失败于生图工作台既有两处问题：测试文件未使用的 `_` 参数和工作台 `useEffect` 缺少 `loadHistory` 依赖；本包文件的定向 lint 已通过，本轮未改动生图模块。

## 已修复的中间故障

- `AgentContext` 的 null attribute 清理与 ConcurrentHashMap 冲突；`ReactWorkflowRootNode` 曾覆盖已准备的文件清单；输入事件曾早于工作区物化并可能误报 AVAILABLE；超长文本行曾可能伪造后续行号；旧历史授权曾只看已登记 input，而漏掉尚未选文件的受控会话。上述代码路径已修正并纳入定向检查。
- 早期会话文件数只靠先读列表计数，现改为仓储原子预留与释放，并提供旧表补列脚本。

## master 搬运与适配

- 直接参考新版 master `AgentFileController` / `ConversationFileApplicationService` 的上传分层、`useAttachmentUploads` / `uploadQueue` 的队列与重试、`ExecutionLedgerRunSupport` 的 Run 后输入登记、`FileUtil` 的模型文件清单、`WorkspaceSessionFileMaterializer` 与 `WorkspaceService/PathGuard` 的物化和路径防护、`WorkspaceList/Glob/Grep/Read/TextReader/ReadStateStore/Write/Edit` 的参数、预算和观察语义，以及 `WorkspaceFileRegistration` 的显式产物登记。
- 安全适配：本项目不用 master 的 Python FileInfo/URL/同名覆盖；改用不可变 fileId、Local/S3 Content Port、现有 Ledger、后端 Runtime Event 和受控 Reader。master 工作区允许会话共享与绝对路径，本项目每 Run 独立且只接受相对路径；master 写入即同步文件服务，本项目写入后需显式 register。master 图片多模态读取未搬入，工具描述如实限定为文本读取。
- 详细逐项来源及差异以 `openspec/changes/align-master-conversation-files-and-workspace/master-migration-audit.md` 为准。下一窗口先核对任务表和 Git 工作区，不要重做已接入能力，也不要把这份交接当作真实验收报告。
