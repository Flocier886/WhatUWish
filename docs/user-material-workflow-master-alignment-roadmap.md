# 用户材料全链路与新版 master 对齐：大阶段方向记录

进度更新（2026-11-03）：第一包、第二包材料工具及共享会话工作区修正已具备实现和代表性真实验证；用户已确认本次修正阶段结算。当前已验证范围、Live 终态产物 ID 差异及部署限制见 `docs/session-workspace-lifecycle-handoff.md`。下一包按第 3 节先探索自由分析与执行；下文保留规划时的原始语义。

记录日期：2026-10-24。当前分支：261024-flocier-user-material-workflow。本文记录本轮商定的产品方向、能力包和开发约定，供后续窗口继续；它不是首包实施规格，也不表示候选功能均已获准开发或完成验收。本轮不修改业务功能。

## 1. 目标与优先级

本大阶段先补齐具体可用的产品能力：用户把文件交给产品，文件能被管理、授权、定位和识别；Agent 能理解并使用其中内容，必要时进行自由分析；生成的文件能安全地回收、展示和交付。文件输入与文件产出要形成一条真实可用、可追溯、可回放的路径，而不是只加一个上传按钮或一条最小输入链。

在这条主线具备足够产品可用性和稳定性后，再讨论其他新版 master 工具、外部服务、主 Agent 的子 Agent 协作、后台任务和其他主流程能力。后者不是用户材料主线的通用前置，也不得为赶进度提前整体搬入。

本项目以完整新版 D:/JavaStudy/ai-agent-master-02/ai-agent-master 为主要参考，不使用曾混合新旧版本的同级旧 master。参考入口是其 README.md 的产品能力说明以及对应 Java、Python、前端真实调用链。README 说明目标效果，源码和实际运行合同决定如何迁移；两者不一致时记录差异并以核对结果讨论。

## 2. 当前基线与缺口

- 本项目已有 Skill Runtime、Ledger / Memory / Artifact、Rich Runtime、Live SSE / History Replay，以及 DeepSearch、Report、图片生成等阶段能力；RAG、MCP 等已有能力须按对应交接核对。不要把这些重做或称作本轮新建。
- 现有 Artifact 更偏向 Agent 产出的安全保存和交付。Report 已有针对同 Session 可见的输出文本 Artifact 的输入解析；这不等于用户上传文件的完整输入、授权、工作区和 Agent 使用链。
- 当前前端任务输入区的附件入口仍是占位提示，主请求对象也没有完整的附件合同；用户文件尚不能沿任务输入自然进入 Agent。后续先用真实代码盘点确认每一处缺口，不能凭本段概述推断实现细节。
- 旧交接文档中“待审核、待提交”等记录保留其记录时语义。新分支已经由用户自行创建，本轮只写方向；历史阶段的验收、提交和归档状态须分别以对应专题交接及当前 Git 事实核对，不能因进入本路线而自动改写。

## 3. 四个能力包与连接关系

四包是一条端到端能力链的讨论框架，不是四个已批准的 OpenSpec，也不是必须机械顺序上线的独立系统。每包的具体边界、接口和验收条件在启动该包前对照新版 master 再定。

### 第一包：文件工作台与 Agent 可见性

解决“用户上传的文件如何被管理、如何被 Agent 定位和识别”。重点核对 master 的上传与文件服务、会话 / Run 归属、元数据和授权、文件列表与选择、受控会话工作区物化、Agent 的文件发现与读写，以及输入文件和输出 Artifact 如何关联。前端任务输入、进度、失败反馈和文件交付要一起设计，不把前端留到最后补救。

首包的目标是形成可信的文件入口和工作区基础设施，使后续文档解析、数据处理及沙箱分析有明确的文件来源、身份和访问边界。首包内部可分小阶段，但不能把“只有上传成功”宣称为整个首包完成。首先应核对 master 的 AgentFileController、ConversationFileApplicationService、WorkspaceSessionFileMaterializer、workspace 工具，以及 ui/src/services/agentFile.ts、ui/src/utils/agentRequest.ts 的真实职责和调用链。

### 第二包：材料理解与处理

解决“文件内容如何被 Agent 更好地了解到、如何被使用”。以 master 的 docread、dataprep 及相关服务为重点，核对支持的格式、解析 / 清洗能力、工具输入输出、失败处理、内容边界和 Agent 可见的 observation。已有 RAG 与一次性文件阅读的职责须分清；是否复用索引、OCR 或其他服务，以源码和实际需要为准，不在方向文档里预定架构。

### 第三包：自由分析与执行

以 master 的 code_interpreter 与相关分析能力为参照，核对隔离执行、文件交换、超时与取消、执行结果观察、图表和新文件回收。沙箱及外部服务依赖须明确成本和部署条件；Agent 应得到足以继续决策的结果，同时不得泄露内部存储定位信息。不要用一个只会跑示例代码的工具冒充完整分析链。

### 第四包：产物交付与体验

复用本项目已有 Report、图片生成、Artifact 文件服务、Reader、Live / Replay 基础，按真实需求评估 master 的 document_generate、slides_generate、chart_generator、canvas，以及 PDF / DOCX / PPTX / Excel / HTML 等交付能力。哪些要直接搬运、哪些经已有 Report 衔接、哪些暂缓，按用户价值、依赖和真实实现差异商定。产出后的可阅读性、前端呈现与下载是功能完成的一部分。

四包跑通后，才按需要继续评估其他 master 工具、外部数据源、GenUI、NL2SQL、多 Agent / HITL 等。它们目前是后续候选，不构成本轮承诺的实施清单。

## 4. 搬运和适配约定

1. 每个小阶段先读新版 master 的 README 对应介绍，再沿前端入口、Java 运行时、Python 工具 / 服务、文件服务、Prompt、配置和测试追到真实流程；对照本项目现有能力，记录“已具备、缺失、差异、依赖”。不要只复制工具名或凭印象重写。
2. 理解职责后，优先复用适用的核心代码、参数、配置默认值、完整 Prompt、工具合同与关键错误 / 降级行为；用户允许直接搬用。必要适配应说明原因和对主要产品效果的影响，避免明显功能缩水或设计走偏。“对齐 master 的设计重量”也不意味着无条件复制与本项目无关的平台层。
3. 先维护本项目既有 Ledger、Memory、Artifact、Runtime Event / Replay 和安全边界，再连接新能力。新工具的 observation 必须留下支持 ReAct 下一步判断的信息；历史事实与面向前端的展示投影分层，不能以 UI 需要反推数据库权威模型。
4. 每个小阶段都用实际输入、运行过程、文件结果、失败场景与 Live / Replay 代表性路径验证。记录已验证事实、未完成及完成条件、阶段外问题、已修复中间故障；未经用户审核或缺少证据，不标记完成。不要在本方向文档预填“已验收”的未来事实。
5. 保持“少造新框架、不过度缩减能力”的平衡。实施前说明哪些 master 设计因本项目架构、安全、部署或外部依赖而需要调整；若一项改动可能改变主要功能效果，先把证据和取舍交给用户讨论。

## 5. Artifact 安全与前端体验

用户指出现有产物安全限制可能让某些生成文件必须点击“预览”才可看到，与新版 master 的直接阅读体验有差距。后续应逐类检查究竟是前端交互、后端预览策略、文件内容合同还是两者组合造成；对于经过后端判定可安全内联的内容，允许生成后在合适位置直接展示，不把额外点击当作普遍安全要求。

安全职责仍在后端：归属和权限校验、限长与内容类型策略、安全转换或隔离、流式下载、软删除降级和可审计的交付事实。前端只消费稳定 API / SSE 与后端版本化的 preview.kind + preview.schemaVersion；Rich 过程展示继续使用 presentation.kind + presentationSchemaVersion。不得向前端暴露 storageKey、storageRef、对象存储地址或未经授权的原始正文，也不得仅靠扩展名、MIME 或工具名猜测 Artifact Renderer。Live、终态与 History Replay 的交付语义要一致。

## 6. 下一步：首包第一小阶段的规划入口

本轮只确立路线，不拆首包任务、不实施 API / UI / 数据表，也不提交或推送。下一轮从第一包开始：核对新版 master 文件工作台的产品效果和完整源码链；核对本项目任务输入、会话、Artifact、文件服务与前端合同；列出可直接搬运与需适配的部分；据此商定第一小阶段的边界、顺序、验收和 OpenSpec。若发现四包之间有不可跳过的依赖或更合理的切分，再依据代码证据调整路线。

继续阅读入口：AGENTS.md、docs/post-memory-development-roadmap.md（历史优先级）、docs/deepsearch-simplification-handoff.md（DeepSearch 最新专题状态）、docs/frontend-ledger-output-handoff.md、docs/artifact-content-access-release-handoff.md、docs/artifact-renderer-experience-release-handoff.md、docs/artifact-object-storage-runtime-release-handoff.md、docs/report-rich-tool-release-handoff.md，以及新版 master README.md。专题交接中的完成 / 未完成 / 已修复事项仍分别有效，不由本文件覆盖。
