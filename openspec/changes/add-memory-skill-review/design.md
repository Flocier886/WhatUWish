## Context

本阶段承接 `add-react-session-working-memory`、`persist-react-working-memory-incrementally` 和 `add-working-memory-session-search`，实施记忆升级第四阶段：将任务中可复用的方法沉淀为 Skill。路线文档已更新当前入口，第一步证据保留为历史记录；后续阶段已经实现的逐条持久化与查询行为继续保持。

本项目现有入口和约束：

- `ReactAgentWorkflowExecuteStrategy` 完成工作记忆段、结束主 Run，并交付结果；`ReactWorkflowRunAgentsNode` 在 SummaryAgent 之前复制 `reactMemorySnapshot`。
- `ReActAgent` 负责逐条先持久化后追加消息，并在 think 前压缩；不能直接以相同 session 再运行一次而不隔离。
- `ToolAskExecutor`、`DefaultToolRunner`、`LedgerFactService` 还有独立的模型及工具事实记录。仅设置空 printer 或替换 requestId 不构成完整隔离。
- 已有 `skill_tool/read/list/glob/grep/script_runner` 和 `DefaultSkillRegistry.refresh()`；缺少写入、编辑及后台调度。部分文件工具依赖已注册 Skill，新 Skill 在刷新前尚不可由这些工具正常定位。
- 用户要求优先搬用 master 已有实现，保持职责直白，不建设复杂抽象、审批流程或独立新工作流。用户先授权 apply 和离线验证，后于 2026-10-21 追加简短真实验证授权；可临时降低触发条件，但不修改生产默认参数。

### 直接参考源码及适配清单

参考根固定为 `D:/JavaStudy/ai-agent-master-02/ai-agent-master`，以下为该根相对路径；不使用混合版 `ai-agent-master` 替代。

| master 源码 | 借用内容 | 本项目必要适配 |
| --- | --- | --- |
| `Reactor-agent-domain/.../service/execute/support/ReactTurnCloseSupport.java`、`.../memory/ltm/LtmTurnSyncSupport.java` | 成功后以快照调度，不阻塞用户交付 | 接现有成功收尾和 `reactMemorySnapshot`；不接偏好 sync/prefetch |
| `Reactor-agent-infrastructure/.../memory/BackgroundReviewServiceImpl.java` | 会话成功计数、间隔、inFlight、有界队列、拒绝/失败处理 | 去 owner、CuratedMemoryStore 硬依赖，使用本项目配置和 Repository |
| `Reactor-agent-domain/.../memory/ltm/LtmAgentForkSupport.java`、`LtmForkParity.java` | 新 context、父 system/消息快照、尾部复盘指令、限制工具、步数/超时、禁止嵌套副作用 | 复用现有 ReAct；集中限制工作记忆、Ledger 和事件；新增写工具仅复盘可执行 |
| `Reactor-agent-domain/.../memory/ltm/LtmPromptGuidance.java` | 优先搬用适用提示词原文，保留完整规则、优先更新顺序、类别级命名和允许不保存等细节 | 仅适配工具名、路径及本项目能力边界；移除 user/curated 偏好指令，不引入 FLUSH_DIRECTIVE；代码注释和设计说明使用中文 |
| `Reactor-agent-domain/.../runtime/tool/workspace/WorkspaceWriteTool.java`、`WorkspaceEditTool.java` | UTF-8 写入、限长、先读后改、修改冲突检查、唯一文本匹配和 replace_all | 只写 Skill 库，适配 BaseTool/observation；不复制 PlanModeState、WorkspaceFileRegistration |
| `Reactor-agent-domain/.../runtime/tool/skill/SkillVirtualPaths.java` | 虚拟路径映射到配置的 Skill 库、路径约束 | 复用本项目 SkillPathGuard 和配置根，不引入会话 Workspace |
| `Reactor-agent-app/src/main/resources/db/schema.sql` 的 `ai_agent_ltm_fork_execution` | 来源关联、执行状态、步数、耗时及错误记录 | 新建 Skill 复盘专用表，去 owner 和 curated 条目计数，记录实际 Skill 变更 |

`...` 分别表示 `src/main/java/org/wwz/ai/domain/agent` 或 `src/main/java/org/wwz/ai/infrastructure` 下对应包。实施前逐项打开原文件核对，以此表建立源代码参考记录，不只根据宏观描述自行重写。

## Goals / Non-Goals

**目标**

- 对齐 master 的成功轮次后台复盘、模型判断、文件沉淀和下次使用的主要行为。
- 单用户无需 userId 和偏好存储；后台失败不改变主任务结果。
- 明确单次运行模式，复用原 ReAct 循环，隔离判断集中在少量边界方法。
- 保留实际写入与注册结果的证据，不把“模型复盘正常结束”误作“Skill 可使用”。

**范围外**

- 稳定偏好/事实记忆、压缩前 flush、向量/RAG、自动全历史扫描。
- SummaryAgent 收口、Plan-Execute、PlanMode、通用子 Agent 平台、通用 Workspace。
- Skill 审批/候选晋级平台、自动执行新脚本、版本管理平台、新前端协议或交付卡片。

## Decisions

### 1. 成功收尾后的独立调度

在现有主工作流成功收尾处，以主 Run 已结束、具有有效 ReAct 终答且非步数耗尽为条件调度。复制 `reactMemorySnapshot`、已冻结的 ReAct system、父工具描述/定义以及来源 session/request/run 标识；不把 SummaryAgent 输出追加进去，不重新读 READY 消息替代触发时的快照。

调度调用自身吞掉并记录异常，不能使外围 catch 把已完成的 Run 改成 FAILED，也不能阻塞结果交付。没有有效消息、功能关闭或 Skill runtime 不可用时直接跳过。

沿用 master：每 session 成功轮数递增，达到间隔倍数才尝试；同 session 使用 inFlight 防并行复盘；线程池及队列有界，饱和即跳过、不占主请求线程等待。计数和待执行队列是进程内状态，重启重置，不补跑遗漏任务。

建议配置 `memory.skill-review`：`enabled=true`、`nudge-interval=5`、`max-steps=6`、`timeout-seconds=90`。5/90 对齐 master 生产配置，master 类默认间隔是 10；本项目把 6 步也显式配置以便本地验收。复盘执行器参考 master 的 4 线程/64 队列；为实现 Future 超时所需的执行资源同样有界，不能使用无限池或让同一池任务等待自己队列内的子任务。沿用其有界调度/执行模式即可，不建设任务调度平台。

Skill 复盘由自身开关与 Skill runtime 控制，不把数据库工作记忆开关误作必要条件；快照存在时关闭工作记忆持久化也可复盘。`enabled=false` 不计数、不调度、不写复盘记录、不改主运行行为。

### 2. 复用 ReAct，以集中运行策略控制副作用

增加具名的单次运行模式（如 `MAIN` / `SKILL_REVIEW`），默认 MAIN；由服务端创建 context 时设置，不接受模型参数控制。采用一个轻量策略入口集中表达“是否写主工作记忆、是否执行压缩、是否记录主 Ledger/发布事件、是否允许调度复盘”。不引入可任意组合的大量布尔开关或通用策略框架。

后台 runner 只负责构造独立 context、消息快照、工具能力、预算和执行结果，再调用已有 ReAct；不调用整个包含 SummaryAgent 的主工作流，不复制 think/act 算法。ReAct 在初始化、消息追加、压缩、模型请求元数据和工具批次边界调用集中策略。Ledger 在既有记录入口统一识别服务端传来的运行模式，不能依靠假 runId、空标识或数据库外键失败规避持久化。

| 边界 | MAIN | SKILL_REVIEW |
| --- | --- | --- |
| 工作记忆 | 现有先持久化再追加，正常压缩 | 独立内存消息，不读写主工作记忆或触发其压缩 |
| Run/LLM/tool Ledger 与 Runtime Event | 完整保留既有规则 | 不创建主运行事实，统一使用独立复盘记录 |
| Printer/resultWriter | 原有 Live 与交付 | 不绑定用户 printer/resultWriter，不发布用户事件 |
| 调用标识 | 原有主标识 | 独立 reviewId/requestId，父标识仅用于来源关联 |
| 工具批次 | 保留现有并发能力与顺序 | 按模型调用顺序串行执行，消息仍按 call id 对齐 |
| 完成后调度 | 符合条件可触发 | 明确禁止，且 runner 不进入主流程收尾 |

不得修改 Spring singleton 上的全局 `workingMemoryEnabled` 或工具服务状态作为模式切换。context 内 memory、messages/tool calls、属性及文件读取状态应独立复制，后台可变状态不能与父 context 共用。工具参数及请求 metadata 也由 fork 构建，不能携带父执行中的 invocation 上下文。

### 3. 沿用父前缀和运行时白名单，写工具只对复盘开放

固定父 system，保留消息前缀，在尾部追加独立 USER 复盘指令，不重写历史消息。保留父工具 schema 快照并补充仅复盘需要的写入/编辑定义；实际执行集合独立构建，只包含 Skill 发现、read/list/glob/grep 及新增 write/edit。ToolRunner 在工具执行及 Ledger 建立前集中校验白名单，历史工具可被描述但不可执行。不得复用捕获了父 context 的可变工具实例。

这沿用 master“模型可见定义和执行权限分开”的方式；由于本项目写工具只向复盘提供，schema 会有必要追加，不承诺与父请求字节一致或缓存命中。当前不开放 `memory`、`session_search`、MCP、业务 Rich Tool、通用 shell 和 `skill_script_runner_tool`。可以写 scripts/reference/template 文件，但后台不执行脚本；master 的 bash/Skill Creator 本来也是可选创作路径。后续主任务仍按现有受控 script runner 使用脚本。

### 4. 只补齐 Skill 库文件能力

新增 `skill_write_tool` 和 `skill_edit_tool`（正式名称实现时以现有命名规范核对），参数沿用本项目 `skill_name + path`：write 提供完整 content；edit 提供 old_string/new_string/replace_all。写入根优先使用已注册 Skill 的真实根；新 Skill 使用配置列表的第一个有效根，默认 `runtime/skills`。不要求先在 Registry 中存在才能新建包。

Skill 文件服务集中解析包名、相对路径、读写和变更信息。复用 SkillPathGuard，并拒绝绝对路径、`..` 越界及符号链接/junction 导致的根外写入。只支持包内文本，不提供删除。写入 UTF-8、受字符上限约束，沿用 master 直写后返回，不增加审批、数据库/文件双写事务或全包发布状态机。

复用 read/list/glob/grep 的现有实现；在复盘文件解析入口允许访问当前 Skill 根内尚未注册的新包，普通主任务仍保持当前已注册包的访问合同。read 为复盘记录文件内容摘要/hash 与修改时间；write/edit 成功后同步更新该状态。edit 延续 master 的先读后改、内容变化要求重读、默认唯一匹配、显式 replace_all 行为。共享库文件的写入/编辑在短临界区内检查并落盘，避免两个会话同时更新同一文件时绕过冲突检查；不锁整个模型复盘过程。

实际实现沿用 master 默认的 200000 字符写入上限。本项目将同一轻量读取版本检查同时用于已有文件的 write，防止全量覆盖绕过 edit 冲突检查；新文件无需先读。这是共享 Skill 库的适配，master 原版 write 允许直接覆盖。短读写及取消协调共用锁，不包含模型请求。

观察结果使用现有 ToolResultPayload，至少包含包名、相对路径、实际创建/修改/未变化、字符数或替换次数、限长错误说明；只有落盘成功才返回成功。去掉 Workspace 写工具的 PlanModeState 同步、会话文件登记和 file SSE，不把 Skill 文件登记为本轮 Artifact。

### 5. 复盘提示词直接适配 master

提示词优先直接搬用 master 原文，保留其原有语言、完整约束和表达细节，不根据概述重新撰写、擅自精简或为了统一中文而翻译。只有依赖本项目内部信息的工具名、路径、上下文格式及未接入能力需要修改；每处实质改动应能说明对应的适配原因。中文要求用于本项目文档和代码注释，不覆盖此处沿用参考提示词原文的约定。

采用 `REVIEW_SKILL_GUIDANCE` 的主要规则和优先顺序，映射本项目工具名称：先查看已用 Skill 和同类 Skill；优先修补、扩展、增加辅助资料，最后才新建类别级 Skill；排除任务进度、临时 TODO 和单次错误流水；无新内容可直接结束。新 SKILL.md 使用现有解析器支持的简单 YAML frontmatter，至少提供 name/description。

移除 `REVIEW_DIRECTIVE` 中 memory user/curated 和 owner 内容，明确历史对话是复盘材料。不强制生成，不按成功工具数量打分，不把一次成功经验自动等同为通用方法。指令说明本次是后台 Skill 维护，不能执行原用户任务或向用户交付结果。

### 6. 写入完成后刷新并核验发现链

复盘跟踪写工具实际成功修改的包内相对路径及内容变化，不使用模型总结或 master 的 curated `applied_count` 估算 Skill 数量。正常结束、执行失败或超时后，如果已经发生写入，都应刷新 Registry 并核验被修改包的解析/注册结果。相同内容重写不计实际变更。

有效包应在后续创建的主工具集合中出现；当前在途主 Run 的工具 schema 不动态重建。文件写入成功但包格式非法或 Registry 刷新失败时，应记录文件已写但不可用、具体错误及实际变更，不能报告沉淀成功。没有文件变化时标记无变更，仍是正常复盘结果。

刷新及发现核验是本项目 Skill Registry 对接补充，不宣称 master 已有完全相同闭环。核验除包名外还比较实际文件路径，避免多配置根下同名包掩盖本次写入包注册失败。

采用 master 的直接文件写入语义：错误或超时不回滚之前成功写入的文件，不提供跨文件原子性。超时会设置该 fork 的取消状态并 cancel Future；循环和写入前检查取消，防止被取消任务在新的步骤继续写入。已进入落盘临界区的操作可完成，应计入真实变更；不宣称取消等于上游请求硬中止或已写文件回滚。终态记录和刷新应在协调好已开始的短文件操作后完成，晚返回不能覆盖 TIMEOUT 为 SUCCESS。

### 7. 独立执行记录与数据库部署

参考 master fork 审计表，新增 `memory_skill_review_execution`，不扩展已有 memory_message 或主 Run Ledger。建议字段：

| 字段 | 中文含义 |
| --- | --- |
| id / review_id | 数据库主键 / 复盘唯一标识 |
| session_id | 来源会话标识 |
| trigger_request_id / trigger_run_id | 来源主请求 / 主 Run 标识 |
| fork_request_id | 后台复盘请求标识 |
| status / skip_reason | RUNNING、SUCCESS、FAILED、SKIPPED、TIMEOUT 及跳过原因 |
| success_turn_count / snapshot_message_count | 触发成功轮数 / 快照消息数 |
| max_steps / timeout_seconds / duration_ms | 步数预算 / 超时预算 / 实际耗时 |
| changed_file_count / changed_files_json | 实际变更数量及包内路径、创建/更新等限长信息 |
| refresh_status / validation_summary | 注册表刷新结果及相关包的限长校验结果 |
| error_code / error_message | 限长错误分类及说明 |
| create_time / update_time | 创建及更新时间 |

`review_id` 唯一；索引覆盖 session+id、trigger_run_id、status+id。表和全部字段必须中文 COMMENT；类型和长度沿现有 MyBatis/数据库约定，并提供新库 schema 与已有库幂等增量 SQL。记录不包含完整对话、模型原始响应、Skill 正文或宿主绝对路径。

调度间隔未达到和功能关闭不逐轮落表；已达阈值的 in-flight/队列拒绝可记录 SKIPPED。复盘执行前建立 RUNNING 记录；记录无法建立时跳过后台写入并记录日志，不影响主请求。结束时记录真实终态。主服务崩溃后可能留下 RUNNING，本阶段不增加持久队列/自动重放；交接明确此限制。无变更用 SUCCESS+changed_file_count=0 表达，解析失败/工具错误未恢复/步数耗尽不能仅凭返回文本记为有效沉淀成功。

当前仅提供 MySQL 审计 Repository，随 `ledger.persistence.type=mysql` 装配。没有该适配器时后台受控跳过，不以无审计模式写文件。独立建表脚本 `docs/sql/memory-skill-review.sql` 同时用于新库和已有库，只新增表，无历史回填；`IF NOT EXISTS` 不修复异构同名表。已完成静态检查及本轮真实数据库部署，核对 21 个字段、索引、实体/Mapper 对应及中文 COMMENT 与源 SQL 的逐字一致性。测试加载脚本显式采用 UTF-8，避免 Windows 默认编码造成乱码。

## Risks / Trade-offs

- [模型沉淀质量不确定] → 沿用 master 的约束与优先级，真实验证新建、更新、无变更及后续读取，不承诺每次都生成高质量 Skill。
- [短会话或重启不触发] → 明确按同会话进程内计数，生产间隔 5；真实验证可用隔离配置设为 1，不改变生产默认值。
- [每次复盘额外模型成本与当前窗口大小相关] → 有界并发、6 步/90 秒、功能开关；不误用 master 遗留 material-max-chars 配置假称已经裁剪输入。
- [fork 污染主数据库或前端] → 在 memory、LLM/tool Ledger、事件边界验证集中模式，白名单拒绝在业务调用前生效。
- [共享 Skill 文件更新冲突/半完成包] → 串行复盘批次、文件级短临界区和内容冲突检查；记录部分写入和注册失败，不建设复杂事务平台。
- [取消不代表物理硬中止] → 写入检查取消、协调已开始操作、终态保护，已写文件保留并报告；底层外部请求的硬取消不在本阶段承诺内。

## Migration Plan

1. 已核对 master 源码映射和现有记录入口，完成模式隔离、文件工具、成功触发及后台调度；可通过关闭复盘开关停用。
2. 已提供表结构/幂等增量 SQL，并在 dev MySQL 部署，通过 SHOW CREATE TABLE 等核验结构及中文注释；未迁移现有记忆和 Skill 文件。
3. 本轮已完成编译及 57 项定向离线测试；测试中使用临时 Skill 目录、真实文件操作、可控模型/Repository 替身，正式运行时没有新增 mock 路径。
4. 本轮追加真实 `gpt-6-sol` 新建、更新、无变更、后续主任务使用及数据库/服务层 Replay 隔离验证，三类共 12 项测试通过。临时间隔 1、超时 240 秒仅限测试；生产仍为 5/6/90。测试数据和临时 Skill 已定向清理，证据见阶段交接。未做浏览器/SSE 验收。
5. 需要停用时关闭 `memory.skill-review.enabled`；已经沉淀的 Skill 文件保留，记录表保留。不自动删除用户文件或切换分支。

## Open Questions

当前无需要用户补充才能规划的阻塞问题。类名与精确配置绑定位置可按现有包结构微调，但不改变以上行为或新增范围；发现必须改变隔离边界、写入权限或依赖平台时应先更新阶段设计说明原因。

## 阶段交接状态

- **已验证事实**：已对照 master 调度/fork/英文提示词/Workspace 文件实现，完成代码及中文注释；编译、上轮 17 类共 57 项定向离线测试通过；本轮三类共 12 项（含 1 项真实三场景）通过，实际建表、精确中文注释及隔离验证通过。详见 `docs/memory-skill-review-handoff.md`。
- **阶段内未完成**：task 6.4 已有真实证据，实施任务 22/22；用户已批准提交当前分支，当前没有阻塞本阶段提交的实施任务，推送、合并和归档等待另行指令。
- **阶段外问题**：SummaryAgent 重复终答、稳定偏好身份治理、主链跨系统事务、后台任务跨重启恢复不在本次范围。
- **已修复中间故障**：首轮离线测试两处 Mockito 重设行为触发旧 Answer，已修正为 doReturn/doAnswer 并复跑通过；SQL 检查脚本曾把 21 个字段预期写为 22，已更正并逐字段匹配实体。两者均不作为生产故障挂账。本轮真实验证另修复 hydrate 共享空集合引起的快照序列化异常、后台空终答的提示词歧义及 Windows SQL 默认编码问题；详见阶段交接的已修复清单。
