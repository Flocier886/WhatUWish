## Context

本变更是用户材料路线的第一包：让用户在 Run 前上传文件、在会话中管理文件、按轮选用文件，并让 Agent 在受控工作区定位、读取和产出文件。它是后续 docread/dataprep 和 code_interpreter 的输入基础，但本包自身必须完成真实端到端闭环。

当前 TaskComposer 的附件按钮为占位；AutoAgentRequestDTO 和 AgentExecuteCommand 没有通用文件字段。前端本地生成 sessionId，RuntimeEventController 在发送时生成 runId/requestId；Run 发生前尚无可供附件绑定的 Run。已有 Artifact Ledger 和 Local/S3 内容存储、受控输出预览/下载、Live/Replay 均应复用。生图工作台的 multipart 请求及 WORKBENCH execution 只提供内容写入和输入登记参考，不是普通 Agent Run 的上传入口。

新版 master 的实证链是 AgentFileController → ConversationFileApplicationService → ConversationFilePort/ReactorFileGateway → Python file_manage/FileInfo；前端 useAttachmentUploads/uploadQueue/agentFile/agentRequest 将已上传文件编入 sessionFiles；Run 创建后 ExecutionLedgerRunSupport 登记 input Artifact；PrepareAgentContextNode、FileUtil、WorkspaceSessionFileMaterializer 和 workspace_* 让模型看到并使用文件。master 的文件 URL、文件名逻辑键及同名覆盖方式与本项目安全合同不完全相容，须在明确标注的边界适配。README 中的 workspace_* 和文件工具是产品效果参照，源码与测试是移植依据。

## Goals / Non-Goals

**Goals:**

- 对齐 master 的附件队列、会话文件管理、Agent 文件清单、受控工作区工具及完整输入/产出路径，优先搬用可适配的代码、参数、Prompt 和测试。
- 在本项目建立上传前的会话文件身份及上传后的稳定 fileId，并在每轮发送时关联 Run 输入事实；文件字节只保存一次，同一文件可跨轮复用。
- 文件内容与内部 locator 始终由后端持有；Agent 和浏览器只获得其职责所需的元数据、相对工作区路径或受控内容。
- 上传、预览、移除、失败重试、运行、交付和历史具有可解释的状态；形成有代表性的真实文件闭环。

**Non-Goals:**

- 不实现文档深度解析、表格清洗、OCR、沙箱代码执行或任意格式预览；这些分别留给后续包。
- 不整体迁入 master 的 Python FileInfo 数据库或 URL 寻址方式，不重建现有 Artifact Store、Ledger 与 Reader。
- 不引入通用多租户权限平台、主 Agent 子 Agent 调度或 Plan Mode；文件授权必须独立成立且不假定 sessionId 本身是权限凭据。
- 不改造已交付的生图工作台流程，不在本次规划中提交或启动业务实现。

## Decisions

### 1. 会话文件与 Run 输入分两层建模

新增稳定会话文件记录：fileId、sessionId、授权作用域、原始安全化显示名、内容类型、字节数、校验和、内部 content locator、状态、创建/移除时间。上传验证和存储完成后才标为 READY；上传前端临时队列项不是服务端文件。上传事实由会话文件表负责，不伪造尚未存在的 Agent Run。发送时仅传有序 fileId；服务端重新查询 READY、同会话、同授权作用域、未移除的文件，固定本轮快照，然后在 Run 建立后逐个登记 input Artifact 或等价 Run-file 引用，使 Runtime Ledger 可回放使用事实。具体选择是复用现有 Artifact input 角色和内容 locator，同时保留 fileId → input Artifact 的可追溯关系；需核验当前 Artifact 唯一键、事务和幂等约束后确定是逐 Run 引用行还是独立关联表，不能在实现时复写原上传行。

替代方案：上传时建立空 Run、把 sessionId 当 runId、每轮重传文件或直接提交 master sessionFiles URL。它们分别造成虚假执行、身份混淆、重复存储和越权访问，均不采用。

### 2. 会话授权先形成可用边界

当前前端随机生成 sessionId，现有历史入口只凭 sessionId 精确查询；这不是跨用户授权。针对新的文件能力，新文件会话由后端签发不可猜测的访问凭据，客户端只在同源受控请求中携带；文件上传、列举、访问、移除及带文件的 Run 提交统一核验会话和凭据。浏览器不提交 owner 或 storage locator。已有纯文本会话继续可用，但旧会话未经可靠绑定不得自动声称拥有文件访问权；其迁移/重新建立文件会话在实现中给出明确 UI 引导。若部署需真正的多用户隔离，应以真实用户身份替代临时会话凭据，不以该凭据冒充成熟的登录系统。输入文件元数据进入历史投影时也须沿同一授权边界检查，避免通过旧历史 API 绕过文件 API。

替代方案：只校验 sessionId 或在服务端默认单用户。前者无法证明请求主体，后者一旦部署范围变化便失效，均不足以承载新文件读取权限。

### 3. 存储复用 Artifact Content Port，元数据单独持久化

用本项目 Local/S3 writer 保存上传的不可变字节；会话文件记录只持有内部 locator，外部 DTO 仅公开 fileId、显示名、大小、受控预览能力和状态。上传采用配置化大小/类型/数量限制、真实字节大小与摘要校验、文件名净化；评估现有 byte[] writer 的内存上限，必要时为大文件增加有界流式写入，而非未经评估将任意文件加载到内存。存储成功但元数据失败时清理对象或标记待回收；数据库成功但对象不可用时标记不可用并禁止发送。软删除先撤销新选择和内容授权，历史 Run 输入事实仍保留安全的元数据快照；物理回收须检查所有引用和保留政策。

替代方案：全套搬入 master Python FileInfo/SQLite 和 Java→Python 上传网关。当前已有权威内容层，双重元数据及多一跳传输没有必要。

### 4. 运行上下文只传可信文件身份和可用路径

参照 master 的请求映射、Run 输入登记、FileUtil 文件清单与 PrepareAgentContextNode。发送入口先完成 fileId 校验，拒绝未就绪、跨会话、已移除及重复不合法 ID；Run 建立后记录有序输入事实。给模型的当前轮用户消息附精简文件清单（显示名、类型、大小、相对工作区路径、使用提示），避免把不可信文件名或内容塞入 system prompt。观察结果要告诉 Agent 文件是否真正物化、可读取及失败原因；不能只有“成功”。旧纯文本请求行为保持兼容。

替代方案：信任前端提交完整 sessionFiles、URL 或伪造 materialized=true。它们破坏授权和模型可见状态与实际状态的一致性。

### 5. 工作区以 master 为主体迁移，按本项目安全边界接线

优先移植 master 的 WorkspaceService/RuntimeOptions/Paths/PathGuard、SessionFileMaterializer、TextReader、ReadStateStore、List/Glob/Grep/Read/Write/Edit 工具及 FileRegistration 和相关完整工具描述/Prompt。逐项核对调用参数、上限、相对路径、截断、分页/续读及错误 observation；与既有 Skill workspace 读写职责做冲突审计，不并行暴露同义工具。每个 Run 在隔离工作区物化被选文件的原始二进制，采用稳定 fileId 映射到唯一安全文件名；清单中路径必须与实际物化一致。限制可读根和可写根，防路径穿越、符号链接逃逸、任意绝对路径和同名覆盖输入；成功写入的生成文件经显式登记再进入 Artifact Ledger 和交付投影，不能把工作区所有临时文件自动交付。Run 结束后的工作区生命周期、容量、清理和再次读取策略要写入配置与测试。

master 对物化失败采取日志后继续；本项目对“本轮明确选用的文件”须显式报告失败，并在 Agent 开始依赖文件前失败或以明确不可用状态继续，不能静默误导模型。具体失败策略取决于 master 工具语义及本项目既有执行错误合同，实施前在测试中固定。

替代方案：仅返回文件 URL 给 Agent，或把 Artifact 内容 API 直接暴露为任意路径读工具。两者不能提供完整、安全的工作区体验。

### 6. 前端和历史以统一投影呈现

搬用 master useAttachmentUploads/uploadQueue 的排队、进度、失败重试、上传中禁发和会话附件映射，并接入本项目 TaskComposer、RuntimeDataSource、会话导航及历史。待发送选择与会话已有文件分开；用户可从会话文件列表重新选择，发送时只提交 fileId。当前轮输入文件与 Agent 输出文件在 Live、终态、Replay 中使用后端拥有的同一身份和展示投影，明确 role；安全预览只经既有 Content Gateway / preview.kind + preview.schemaVersion，能直接内联的安全类型可以在发送/交付处自然展示，无需普遍增加一次“预览”点击。新增输入预览策略须与 output 访问策略分离，不能直接让现有仅允许 visible output 的 ArtifactContentAccessService 接受 input。

master 的 AgentWorkspaceController 会话 ZIP 是独立便利能力，本包不以它为闭环验收前置；先完成单文件的受控交付。若产品评审要求 ZIP，再按同一授权、引用、容量与下载审计另行增补，不因照搬工作区工具而默认暴露整个工作区。

替代方案：前端直接使用 Python 文件 URL、storageRef、MIME 猜测 Renderer 或仅在运行结束展示文件。均不符合现有交付合同。

### 7. 搬运清单与差异记录

| master 来源 | 拟迁移效果 | 本项目接线/必需适配 |
| --- | --- | --- |
| AgentFileController、ConversationFileApplicationService、ConversationFilePort/ReactorFileGateway | HTTP 上传、会话核验、文件结果 | 接本项目授权、Local/S3 内容 Port；不复制 Python 网关和 URL 暴露 |
| Python file_manage/FileInfo/FileInfoOp | 上传、元数据、列表、内容访问语义与异常 | 迁移产品合同及测试，元数据落本项目数据库；不复制同名覆盖 |
| GeneralInput/useAttachmentUploads/uploadQueue/agentFile/agentRequest | 上传队列、选择、失败重试、发送映射 | 接 TaskComposer/RuntimeDataSource，只传 fileId 与会话凭据 |
| ExecutionLedgerRunSupport、PrepareAgentContextNode、FileUtil、BaseAgent | Run 输入记录与模型可见清单 | 接已有 Ledger/AgentContext/Runtime Event，去除内部 URL |
| WorkspaceSessionFileMaterializer、WorkspaceService、PathGuard、workspace_*、FileRegistration | 工作区物化、安全读写、生成文件登记 | 二进制从内部内容 Port 读取，保留工具描述及有用 observation，强化符号链接/输入保护 |
| AgentWorkspaceController | 会话 ZIP 下载 | 暂不迁入本包验收；后续如需另行审查 |

实施时每项记录：master 具体类/函数、被搬用的代码/参数/Prompt、必需适配、功能效果差异与验证证据。若 master 与项目约束冲突，以设计讨论记录理由，不静默缩减功能。

## Risks / Trade-offs

- [现有 sessionId 不是授权] → 新文件会话采用后端签发凭据，旧会话不能无证明绑定；回放中的输入文件投影也按相同边界审查。
- [上传与持久化跨存储无法天然原子化] → 明确暂态、清理/补偿和可重试策略，并测试中途失败。
- [现有 byte[] 内容 Port 对大文件占内存] → 先核对实际限制和部署上限；必要时做有界流式 Port 扩展及 Local/S3 双实现。
- [工作区穿越、软链接、同名覆盖及残留] → 规范化加真实路径校验、隔离目录、不可变输入和运行后清理；覆盖路径边界测试。
- [把文件给 Agent 看却不能真正读取] → 文件清单仅描述实际物化结果；失败反馈进入可见上下文及运行事实。
- [输入文件预览复用输出接口导致越权] → 分离访问策略，保持后端版本化预览和软删除降级；不暴露内部 locator。
- [功能面广，首包容易被拆成仅上传] → 按依赖顺序实施但以端到端闭环验收；未达成之前不得标注首包完成。

## Migration Plan

1. 实施前复核新版 master 固定版本的完整调用链、配置、Prompt、测试和本项目当前数据库约束；对照表冻结第一包可搬运对象和有理由的差异。
2. 增加会话文件元数据与状态迁移、上传内容配置及后端会话凭据签发；保留旧纯文本 Run 行为，旧会话附件入口显示迁移引导。
3. 接前端上传/重试/选择和 Run fileId 映射；再接 Run input 事实、Agent 清单、隔离工作区工具、生成文件登记。
4. 将单文件预览/下载和历史引用接既有 Content Gateway 与 Live/Replay；验证 Local/S3 两种存储、失败补偿和软删除。
5. 先跑定向单元/集成测试，再用真实二进制和文本文件走上传→Run→读取/搜索→产出→交付→Replay；用户验收后再讨论提交、部署切换和后续包。

回滚：接口可关闭新文件入口，停止新上传/新选择；保留元数据与字节以供已发生 Run 的历史追溯，不在回滚时批量删除。任何 schema 回退须确认引用和备份后单独执行。

## Open Questions

- 当前 Artifact Ledger 的唯一键、关联字段和迁移脚本在实施时逐表核对后，Run-file 复用应采用逐 Run input Artifact 行还是独立引用表？语义与验收不变。
- 新文件会话凭据的具体签发、保存和过期方案，如何接现有前端本地 session 导航并在刷新后恢复？安全底线是不靠 sessionId 单独授权，旧会话不得自动接管。
- master 工具组与现有 Skill 文件工具重叠处，保留哪些工具名与描述以免模型困惑？需按实际注册和 Prompt 核对。
- 首包允许的文件类型、单文件/会话限额、保存期限与工作区上限应从 master 参数和本项目 Local/S3 能力实测后确定，而非在提案阶段臆造。
