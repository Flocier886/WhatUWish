# 用户材料全链路与新版 master 对齐：大阶段方向记录

进度更新（2026-11-04）：第一包、第二包及共享会话工作区修正的实施任务已完成；3A 本地开发链与真实 E2B 执行已验证，详见 `docs/controlled-code-execution-3a-handoff.md`。3B 多步分析和 3C 检索来源进入分析的实施记录分别见 `docs/multistep-code-interpreter-3b-handoff.md`、`docs/retrieved-source-analysis-3c-handoff.md`；3C 的网页与 DeepSearch 来源真实闭环已验证，用户审核、最终验收、提交及归档状态仍以专题交接与 Git 事实为准。用户确认后续按下方第 0 节的总体顺序逐阶段开发。当前会话工作区的已验证范围、Live 终态产物 ID 差异及部署限制见 `docs/session-workspace-lifecycle-handoff.md`。第 1—6 节保留 2026-10-24 规划时的原始语义；与第 0 节的后续顺序冲突时，以第 0 节为准。

记录日期：2026-10-24。当前分支：261024-flocier-user-material-workflow。本文记录本轮商定的产品方向、能力包和开发约定，供后续窗口继续；它不是首包实施规格，也不表示候选功能均已获准开发或完成验收。本轮不修改业务功能。

## 0. 2026-11-04 后续开发顺序（当前继续入口）

当前分支为 `261104-flocier-analysis-delivery-workflow`。第一包文件入口和第二包材料理解/处理已形成实施及代表性验证记录，分别见 `docs/conversation-files-first-package-handoff.md`、`docs/conversation-material-reading-and-dataprep-handoff.md`；会话工作区以 `docs/session-workspace-lifecycle-handoff.md` 的较新合同为准。下面是后续能力的**规划顺序**，不是已批准的 OpenSpec、任务完成或用户验收记录。每个小阶段启动前仍须对照 master 当前源码确定准确边界、依赖、验收条件，再单独立项和交接。

| 顺序 | 阶段目标及完成条件 | master 搬运与本项目适配重点 |
| --- | --- | --- |
| 3A 受控代码执行 | Agent 对会话内真实 CSV、Excel 等材料执行 Python，得到计算值、stdout/stderr、失败原因和生成文件；超时及隔离行为可验证。 | 优先搬当前 master 主工具集合实际装配的 `code_execution`、`direct_code_execution.py`、`python_sandbox_executor.py`、runner、权限策略、本地/E2B 后端及关键测试。接已有会话工作区、Java 工具运行时、Artifact Content Port 和 Ledger；明确生产沙箱部署条件，不把本地子进程等同于可信隔离。 |
| 3B 多步自由分析 | Agent 能在受预算约束的循环中生成代码、执行、观察、修正，最终交付结论、数据文件和图表；不能以单次示例执行代替。 | 搬 `code_interpreter.py`、`CIAgent`、完整 `code_interpreter.yaml`、模型适配和执行/权限测试。master 有 Java `CodeInterpreterTool`，但当前默认主工具集合装配的是 `code_execution`；本项目需明确两者的工具发现、使用场景、过程观察与取消语义。先用用户上传材料验收。 |
| 3C 现有检索材料进入分析 | 已有 `web_fetch` 与 DeepSearch 产生的、同会话可见且可访问的来源材料能够经授权进入分析工作区；来源、工具调用和分析产物可追溯、可回放。 | 本项目 `web_fetch` 会产生 source Artifact，而第二包材料解析器当前仅接受 visible output Artifact。为分析输入补受控解析和物化，不把 URL、`storageKey`、宿主路径交给模型；保留已有 DeepSearch/Report 职责，不重做搜索主链。第三包以“上传文件或既有搜索来源→分析→安全交付”闭环结束。 |
| 4A 公域搜索增强 | 现有 `web_search`、`web_fetch`、`deep_search_tool` 在多 Provider、过滤、失败切换和来源提炼上形成可验证提升；当前 DeepSearch 能力不重复开发。 | 本项目搜索 Provider 当前实际只实现 Tavily；对照 master Java `WebSearchTool` 的 Grok/GPT/Exa/Tavily/Brave 方案、`WebFetchTool` 和 Python 搜索内核，优先搬可用代码、参数、错误语义与测试，适配既有搜索来源事实、observation 和 Rich Runtime 合同。外部 Provider 须按真实配置验证。 |
| 4B 宿主平台 CLI | 对齐 master 当前实际装配的 `host_cli`：Agent 在会话工作区调用已安装的 `twitter`、`rdt`，按各 CLI 已有只读命令搜索、读取帖子/评论或时间线，并获得原始输出和执行状态。以代表性真实命令验证，不增设每个命令必须组合成固定工作流的要求。 | 直接参考 master `HostCliTool`、CLI 执行 Port、`HostProcessCliAdapter`、白名单、超时、代理和现有只读限制；适配本站 `BaseTool`、会话工作区、observation/Ledger 与文件登记合同。保留 CLI 原始 stdout/stderr、退出码、超时等信息，不预先建统一社交来源模型。只在对应可执行程序实际存在时向 Agent 装配工具。 |
| 4C OpenCLI 浏览器与其余平台来源 | 对齐 master 的用户本机浏览器 Relay、AgentBrowser 与 OpenCLI 站点能力；Hacker News、GitHub、RSS、Stack Exchange、V2EX、YouTube、B 站、小红书、雪球、Telegram、微博、LinkedIn 等逐项核对实际命令或已有其他入口，按可用的站点能力和访问条件验收。README 提及但缺执行实现的站点保留缺口，不自行发明另一套平台工具。 | 参考 master `BrowserTool`/`AgentBrowserTool`、Relay、OpenCLI 运行时与前端连接体验。master 的 `BrowserTool` 要求 OpenCLI 可执行程序、稳定 `userId` 和在线 Relay；`AgentBrowserTool` 要求 OpenCLI 及配置好的云端浏览器服务。本地 master 副本缺少被忽略的内核和扩展，须补齐匹配版本后核对命令；浏览器工具本身的功能范围以 master 真实实现为准，站点检索先用只读场景验收，不额外收紧其通用能力。 |
| 4D E2B 可视桌面与用户接管 | Agent 遇到登录、按钮、验证码等需人工操作的界面时，可请求用户接管 E2B 沙箱桌面；用户在工作区查看并操作，确认完成后 Agent 恢复执行。Agent 还能通过同沙箱 `bash` 检查桌面/文件状态并继续操作。桌面打开/关闭、超时、归属、恢复事实及 Live/Replay 有真实闭环。 | 以 master 桌面 E2B 模板、`desktop_session/open|close`、`RequestDesktopControlTool`、`BashTool`、Java 暂停/恢复控制和前端桌面预览为依据搬运，并接本项目的会话身份及运行事实。它与 4C 的用户本机浏览器 Relay 是两条不同链路；3A 默认模板及 `require_desktop=False` 仅证明代码执行，不能当作本行验收。 |
| 4E 工作台体验对照改造 | 4D 后单独审计并分批改造主工作台的任务输入、会话导航、运行过程、工具详情、搜索来源、文件阅读与移动端交互；以真实用户路径比较 master，形成可操作的差异清单并逐项验收。 | 前端结构可按本站 React 运行事实合同调整，但产品交互、状态反馈、信息层次和操作效率以 master 为主要目标。后续 5/6 阶段新增能力的界面继续随功能同步完成，不把这些能力的前端留到最后。 |
| 5 丰富产物与画布交付 | 基于已有 Report、图片、Artifact 文件服务和 Reader，按真实任务交付可阅读、可下载、可回放的更多格式和交互内容。前面各阶段的基本图表、数据文件和结论已必须正常交付，不等到此阶段才补文件链。 | 逐项核对 master `document_generate`、`slides_generate`、`excel_generator`、`chart_generator`、模板/主题工具、`canvas`、GenUI 与 PDF/DOCX/PPTX/Excel/HTML 链路；有明确用户价值的能力不得只因旧路线未列名而跳过。保持后端预览策略、版本化 Renderer、Live/终态/Replay 一致。 |
| 6 Agent 协作、交互控制与工具发现 | 对齐 master 的同步/后台子 Agent、任务查询/停止/指导、Task/Plan Mode、AskUserQuestion 及工具按需发现；逐条核对本站已有机制后分小阶段实现与验收。 | 以 master 工具工厂、运行时、前端交互、Ledger/Replay 和真实任务闭环为依据，明确哪些能力可搬、哪些需按本站身份、会话与运行时事实适配；不要把“已有 MCP/会话功能”误算为这些控制能力全部完成。 |
| 7 独立评估私有检索与问数 | 在用户材料、自由分析、多源搜索、交付及协作主线可用后，另行确定多模态 MRAG、Table RAG、NL2SQL 的需求、数据授权和部署成本；明确用户批准的暂缓范围。 | 核对本项目已有 RAG 与 master 的索引、向量/关键词召回、schema/列值检索及业务数据库执行差异；不把整套基础设施作为前述阶段的共同前置。其他外部服务也须先按功能价值和源码证据归档，不能默默忽略。 |

### 产品级真实评测（2026-11-11 待启动）

用户将在后续单独安排一次跨阶段产品测试；具体启动时间和评测范围以届时指令为准，不因某阶段的工具单测或一次 Agent 冒烟而视作已完成。评测前从公开可用的任务集选取适用样本，结合本站与 master 的已实现能力补充自造任务；覆盖真实材料分析、多源搜索、浏览器/桌面接管、Bash 与 skill、产物交付和多步失败恢复。逐题保存任务输入、工具调用顺序、模型实际观察、最终答案、Artifact 原字节及 Live/Replay；记录完成率、正确性、来源可信度、重复调用、无效步骤、耗时和失败原因，并与同版本 master 的代表性演示及可运行场景对照。外部账号、网络和额度导致的不可测项单独列出，不能计入成功或悄然删除。第 5 阶段的丰富产物能力若届时尚未完成，应明确分层评测当前能力，完成后再增加对应题目。当前 4D 的简单 Agent Bash 真实 Run 仅是这项评测的前置冒烟，不代替正式评测。

### 第 4 阶段完整性门槛（2026-11-05 补记）

第 4 阶段不能以 X/Reddit 两站或 `host_cli` 装配成功宣称完成。4A 是已实施的公域搜索；4B、4C、4D 均须分别立项、真实验证、交接。逐项证据与待核对来源见 `docs/stage-4-master-capability-inventory.md`。每次立项先从 master README 的目标能力出发，查工具工厂的实际装配、Java/Python/前端调用、OpenCLI 站点执行内核、配置与测试；按 master 对应版本实际提供的命令和产品入口验证代表性场景，不给所有站点加一套统一搜索、详情、评论或来源对象的额外合同。master README 列出的主要来源（RSS、GitHub、Reddit、Hacker News、Stack Exchange、V2EX、X、Telegram、YouTube、B 站、小红书、微博、雪球，以及来源表的 LinkedIn）必须逐项标记“已真实验证、已实现但待外部条件验证、缺少执行实现、经用户确认不纳入”，不得因目录或 README 提及就标记完成，也不得默默删去。若重要来源的内核、账号或网络条件仍缺失，第 4 阶段结束报告必须列出未闭环项及所需条件，不能把缺口包装成已对齐。

本地 master 可直接核对的事实：`HostCliTool` 默认装配候选为 `twitter`、`rdt`；`BrowserTool`/`AgentBrowserTool`、Browser Relay、`RequestDesktopControlTool` 和桌面会话源码存在。OpenCLI 的 `adapter-host/`、`browser-extension/`、`cli-manifest.json` 在本地副本缺失；前端生成目录包含 Hacker News、YouTube、B 站等站点，却不能证明命令运行。master README 另外提及 Telegram、微博、雪球等，其实现和真实可达性须另行核对。3A 真实 E2B 仅使用默认 `code-interpreter-v1` 模板，桌面模板、noVNC 和用户接管尚未在本站验证。以上是盘点起点，不能替代逐站验收。

本项目向 master 的总体功能对齐还覆盖产物/画布（第 5 阶段）及主 Agent 协作与控制、工具按需发现（第 6 阶段）。第 4 阶段收口时应同步核对 master 其余核心能力并列出后续阶段和缺口；仅 MRAG、NL2SQL 等用户明确认可可暂缓或经核对价值较低的能力，才进入明确的延后清单。每项延后都要写明依据和用户决定，不把“未核对”视作“可忽略”。

### 依赖和搬运事实

- 第三包优先使用第一、第二包已有的文件/会话工作区，不以新增平台搜索或 OpenCLI 为前置。3C 在既有检索能力上完成来源到分析的闭环；之后再扩展来源种类。每个小阶段都要验证模型实际可见的 observation、文件原字节、失败/超时、Artifact 登记以及 Live/Replay，而不只验证工具 HTTP 成功。
- 当前本地新版 master 根目录的 `.gitignore` 明确忽略 `adapter-host/` 和 `browser-extension/`，这两个目录在本地副本中不存在；README、Dockerfile、NOTICE 却引用它们。Java OpenCLI 接入层、Relay 与前端生成目录可供搬运，实际站点适配器源码不能从此副本直接复制。后续应从 NOTICE 所指的上游 OpenCLI 获取与 master 约定匹配的版本，核对 `cli-manifest.json`、构建、许可和真实命令，再决定具体站点的接入与验收；不得仅凭 README 或 UI 目录宣称已支持。
- X/Reddit 的 Java `host_cli` 实现存在于本地 master，执行依赖外部 `twitter-cli`、`rdt-cli`。小红书在手工工具目录中有命令描述，雪球在 README 中有 OpenCLI 示例；这些描述不等于当前副本已具备可运行的站点内核。公开站点、登录站点、外部服务、CLI/MCP 的来源与配置须逐一审计，优先搬用确实存在的实现，不把产品说明反向当作源码事实。
- 平台原生检索不是只有 X/Reddit；4B 对齐 master 独立宿主 CLI，OpenCLI 站点及浏览器链在 4C 核对。完整覆盖范围、站点状态和收口条件以上述第 4 阶段完整性门槛为准，不能从产品文案推断。
- 当前项目没有 master `BrowserTool` 所需的稳定用户身份；文件会话令牌也不是跨会话浏览器账号身份。4C 的登录态归属是明确的接入前提。若 OpenCLI 源码或浏览器依赖暂不可用，4B 的独立 X/Reddit 工作及第 5 阶段可继续，不得用占位 UI 或无结果调用冒充 4C 完成。
- 第 3—5 阶段都沿用本项目 Ledger、Memory、Artifact、Runtime Event/Replay 和 Content API 的权威边界。搜索来源、代码运行事实与交付文件分别建模；前端只消费后端受控投影和内容合同。每个小阶段交接分别记录已验证完成事实、本阶段未完成及条件、阶段外问题、已修复中间故障。提交、推送、归档及最终验收仍依用户后续指令和证据确认。

## 1. 目标与优先级

本大阶段先补齐具体可用的产品能力：用户把文件交给产品，文件能被管理、授权、定位和识别；Agent 能理解并使用其中内容，必要时进行自由分析；生成的文件能安全地回收、展示和交付。文件输入与文件产出要形成一条真实可用、可追溯、可回放的路径，而不是只加一个上传按钮或一条最小输入链。

在这条主线具备足够产品可用性和稳定性后，再讨论其他新版 master 工具、外部服务、主 Agent 的子 Agent 协作、后台任务和其他主流程能力。后者不是用户材料主线的通用前置，也不得为赶进度提前整体搬入。

本项目以完整新版 D:/JavaStudy/ai-agent-master-02/ai-agent-master 为主要参考，不使用曾混合新旧版本的同级旧 master。参考入口是其 README.md 的产品能力说明以及对应 Java、Python、前端真实调用链。README 说明目标效果，源码和实际运行合同决定如何迁移；两者不一致时记录差异并以核对结果讨论。

## 2. 当前基线与缺口

- 本项目已有 Skill Runtime、Ledger / Memory / Artifact、Rich Runtime、Live SSE / History Replay，以及 DeepSearch、Report、图片生成等阶段能力；RAG、MCP 等已有能力须按对应交接核对。不要把这些重做或称作本轮新建。
- 现有 Artifact 更偏向 Agent 产出的安全保存和交付。Report 已有针对同 Session 可见的输出文本 Artifact 的输入解析；这不等于用户上传文件的完整输入、授权、工作区和 Agent 使用链。
- 当前前端任务输入区的附件入口仍是占位提示，主请求对象也没有完整的附件合同；用户文件尚不能沿任务输入自然进入 Agent。后续先用真实代码盘点确认每一处缺口，不能凭本段概述推断实现细节。
- 旧交接文档中“待审核、待提交”等记录保留其记录时语义。新分支已经由用户自行创建，本轮只写方向；历史阶段的验收、提交和归档状态须分别以对应专题交接及当前 Git 事实核对，不能因进入本路线而自动改写。

## 3. 原始四包方向与连接关系（历史记录）

以下保留 2026-10-24 的四包讨论框架。后续实际开发顺序已细化为第 0 节；本节不再作为第三包以后各阶段的排期入口。每包的具体边界、接口和验收条件在启动该包前仍须对照新版 master 再定。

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
