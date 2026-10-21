# 记忆 Skill 后台复盘阶段交接

更新时间：2026-10-21。对应 OpenSpec：`add-memory-skill-review`，分支：`261017-flocier-memory-opt`。

本阶段已完成代码实现、定向离线验证及本轮授权的真实模型/数据库/文件闭环验证。用户已在审核及来源核对后明确批准提交到当前分支，本文随本次提交留档；本次授权只做本地提交，不推送、合并、切换分支或归档。上轮仅离线验证的限制已由本轮真实测试授权更新。

## 已验证的完成事实

### 主成功收尾与独立复盘

- `ReactAgentWorkflowExecuteStrategy` 在主 Run COMPLETED、结果交付之后尝试调度；调度异常不会把已成功的主 Run 改成 FAILED。使用 `ReactWorkflowRunAgentsNode` 已有的 SummaryAgent 前 `reactMemorySnapshot`，不把后置摘要写入复盘材料。
- `BackgroundSkillReviewService` 沿用 master 的同会话成功轮数、间隔倍数、防重入、有界队列及拒绝处理。只有有效 ReAct 终答、非步数耗尽、非嵌套且 Skill runtime 可用的轮次才计数。关闭功能不计数、不调度、不落复盘记录。
- `SkillReviewRunner` 冻结父 system、消息及父工具 schema，独立复制内部可变对象；尾部追加复盘 USER 指令。新 context 使用独立 review/request 标识，只调用现有 ReAct，不进入 SummaryAgent 或主工作流收尾。
- `AgentRunMode` 默认 MAIN，后台为 SKILL_REVIEW。ReAct、LedgerFactService、AbstractAgent 事件及 ToolRunner 在相应边界识别此模式；后台消息只保留在私有内存，不写主工作记忆、不压缩主消息、不建立主 Run/LLM/tool Ledger、不发布用户事件、不登记 Artifact，不绑定 printer/resultWriter，不递归复盘。
- 父工具定义可作为历史前缀被模型看到，实际执行只允许 7 个 Skill 维护工具，越权调用在 Ledger 和业务执行之前拒绝。后台同批工具串行，MAIN 保持原工具并发及 TOOL call id 对齐；主工作记忆逐条先持久化再追加和 Ledger 先持久化再展示继续使用既有链路。

### Skill 文件与发现

- 复盘允许 `skill_tool`、`skill_read_tool`、`skill_list_directory_tool`、`skill_glob_tool`、`skill_grep_tool`、`skill_write_tool`、`skill_edit_tool`。没有开放历史查询、业务 Rich Tool、MCP、shell 或 `skill_script_runner_tool`。可写脚本文件，但后台不执行脚本。
- `SkillReviewFiles` 搬用 master Workspace 文本写入及精确编辑语义，使用 UTF-8 和 200000 字符上限，参数为 `skill_name + path`。包名为单层名称，路径限制在配置 Skill 库的对应包内，检查绝对路径、穿越及符号链接/Windows junction 越界。
- 已注册包使用其 Registry 根；新包写入第一个非空配置 Skill 根。后台 read/list/glob/grep 可访问尚未注册的新包，普通主任务维持已注册包合同。
- edit 必须先读，内容变化要求重读，默认唯一匹配，可显式 replace_all；写后更新读取版本，支持连续编辑。本项目额外把相同的读取版本保护用于覆盖已有文件的 write，新文件无需先读；master 原版 write 不要求先读，这是共享库的轻量适配。
- 工具落盘成功后才返回成功 observation，包含包名、相对路径、创建/更新/未变化、字符数和替换次数。文件检查、短读写及取消协调使用短临界区，不锁模型调用。
- 仅按实际成功写入收集变更，相同内容不计数。结束、失败或超时后有变更则刷新 Registry，并核验相关包及实际写入路径，避免另一配置根的同名包造成虚假成功。刷新和发现核验是本项目对接补充，不宣称 master 已有完全相同实现。
- 无变更是正常结果；写入成功但包无效/刷新失败不能记为成功沉淀。失败前已写入文件会保留，并报告实际变更及注册状态，不提供跨文件回滚。

### 配置及数据库

| 配置/资源 | 当前值或含义 |
| --- | --- |
| `memory.skill-review.enabled` | 默认 true，可用 `MEMORY_SKILL_REVIEW_ENABLED` 关闭 |
| `memory.skill-review.nudge-interval` | 5，同会话有效成功轮数达到倍数时尝试 |
| `memory.skill-review.max-steps` | 6 |
| `memory.skill-review.timeout-seconds` | 90 |
| 调度池 | 4 线程、64 队列，饱和跳过 |
| fork 池 | 4 线程、32 队列，独立于调度池 |
| 模型与 Skill 目录 | 复用现有主 ReAct 模型配置和 Skill runtime 目录，不另建模型别名 |
| 独立审计表 | `memory_skill_review_execution`，21 个字段，全部中文 COMMENT |

新库和已有库均使用 `docs/sql/memory-skill-review.sql`，只新增表，不回填主记忆。`IF NOT EXISTS` 不修补异构同名表。独立记录来源、预算、耗时、RUNNING/SUCCESS/FAILED/SKIPPED/TIMEOUT、实际变更文件及注册结果；不保存完整对话、Skill 正文、模型原始响应或宿主绝对路径。变更明细最多 100 条，文件总数仍为完整计数。

MySQL Repository 随 `ledger.persistence.type=mysql` 装配。缺少适配器或无法建立 RUNNING 记录时，后台跳过文件修改；主请求不受影响。终态仅更新仍为 RUNNING 的对应 review_id，防止重复覆盖。间隔未达到或关闭功能不逐轮落表；达到阈值但防重入/资源饱和可记录 SKIPPED。

2026-10-21 已在 dev 使用的 `localhost:3306/ai-agent-station` 部署该表。真实后台执行已完成独立审计写入和终态更新；通过 SHOW FULL COLUMNS、SHOW INDEX 和 SHOW CREATE TABLE 核验 21 个字段、索引，以及表和全部字段的中文注释。注释与 UTF-8 源 SQL 逐字相等。只新增复盘表，未迁移既有工作记忆或用户 Skill。

### Master 源码参考及适配

参考根固定为 `D:/JavaStudy/ai-agent-master-02/ai-agent-master`，未以混合版 master 替代。完整路径映射见本变更 `design.md`。

| 参考源码 | 本项目实现及必要差异 |
| --- | --- |
| `ReactTurnCloseSupport`、`LtmTurnSyncSupport` | 成功收尾与快照接入；不接偏好同步或 prefetch |
| `BackgroundReviewServiceImpl` | 搬用计数、间隔、防重入和有界调度；去 owner/CuratedMemoryStore 依赖。间隔 5 对齐生产配置，master 类默认值为 10 |
| `LtmAgentForkSupport`、`LtmForkParity` | 独立 context、父前缀和预算；适配本项目模式隔离及工具构建 |
| `LtmPromptGuidance` | `SkillReviewPrompt` 保留适用的英文原文和规则，不翻译、不根据概述重写；只适配工具、路径和未实现能力 |
| `WorkspaceWriteTool`、`WorkspaceEditTool` | 受控文本写入、读取版本及替换；去 PlanMode、会话 Workspace、文件登记及 file SSE；已有文件 write 增加先读保护 |
| `SkillVirtualPaths` | 配置库根映射，复用本项目 SkillPathGuard；不引入通用 Workspace |
| `ai_agent_ltm_fork_execution` | 独立复盘审计，去 owner/偏好条数，增加真实文件变更与注册状态 |

复盘提示词保留 ACTIVE、优先修补已用 Skill→扩展同类 Skill→辅助文件→类别级新建，以及排除 TODO/临时流水、允许 Nothing to save 的规则。移除偏好读写、owner 和不可用的 bash/Skill Creator 指令，增加本项目 frontmatter、先读后改和后台不继续原任务约束。master 的 PRIORITY/STYLE/SKIP 属偏好规则，其中 SKIP 禁止保存完整流程，与 Skill 职责不符，没有搬入。

2026-10-21 真实验证补充了一条必要适配：维护结束后必须返回非空的简短内部结果说明。真实模型曾成功写文件并完成 Registry 刷新，但因“后台不向用户答复”的指令而返回空终答，审计如实记录为 FAILED/review_incomplete。补充说明消除提示词歧义，仍保留 runner 对非空终答、未恢复工具错误和步数耗尽的原有检查，没有把“已写文件”等同整次成功。

### 上轮离线验证证据

编译通过。17 个定向测试类共 **57 项通过，0 失败、0 错误、0 跳过**。日志保存在本地 `temp_work/memory-skill-review-offline-tests.log`，临时目录不是产品 API 或必须提交的交付物。

```powershell
mvn -o -pl ai-agent-station-study-app -am test '-DskipTests=false' '-Dtest=SkillReviewFilesTest,BackgroundSkillReviewServiceTest,SkillReviewIsolationTest,SkillReviewPersistenceMappingTest,ReActAgentMessageContextTest,ReActAgentToolBatchConcurrencyTest,MasterStyleSkillRuntimeFlowTest,SkillScopedPathToolTest,SkillRegistryTest,SkillRegistryValidationTest,SkillScriptRunnerToolTest,IncrementalWorkingMemoryTest,SessionWorkingMemoryTest,ReactWorkingMemoryStrategyTest,WorkingMemorySessionSearchServiceTest,DefaultToolRunnerLifecycleTest,DefaultToolCollectionFactoryTest' '-Dsurefire.failIfNoSpecifiedTests=false' '-DfailIfNoTests=false' -q
```

新增 4 类测试共 17 项，另在既有 `ReactWorkingMemoryStrategyTest` 增加 1 项主交付回归，既有回归 39 项。证据包括：

- 临时目录中的真实新建、读取、连续编辑、刷新后主工具发现和读取；非法包、无变化、冲突、replace_all、路径越界、超长、目录写入失败、取消和部分写入。Windows 临时 junction 测试实际执行，未跳过。
- 关闭/无效不计数、第五轮触发、防重入、队列拒绝恢复、审计建立失败不执行、fork 资源拒绝、无终答/步数耗尽/未恢复错误、注册失败。
- 1 秒可控超时配合模拟不响应中断的上游：部分写入仍刷新，取消后不再写，晚返回不覆盖 TIMEOUT。这是控制逻辑证据，不是真实模型超时证据。
- 实际 ReAct、ToolRunner、LedgerFactService 配合离线模型/Repository 替身，验证冻结前缀、独立上下文、同批 write/read/edit 串行及 memory/Ledger/事件/Artifact 隔离；正式逻辑没有新增 mock 分支。
- 主成功交付后调度抛异常仍保持 COMPLETED；现有逐条持久化、压缩、并发工具、旧记忆查询与 Skill 读取/脚本等定向回归通过。本轮另补真实数据库及服务层 Replay 验证，证据见下。

### 本轮真实验证证据（2026-10-21）

使用显式开启的 `SkillReviewLiveTest`，启动真实 Spring dev 上下文，复用 `gpt-6-sol`、MySQL 和实际文件系统；不替换运行时组件，不直接拼造父消息或调用后台调度器。三个短主任务均通过正式主成功收尾自动触发后台复盘。

| 场景 | review_id | 后台耗时 | 实际变更 | 注册结果 |
| --- | --- | --- | --- | --- |
| 新建可复用发布健康核验 Skill | `24b1869c-bddc-497d-a2dc-4ef5faf968c6` | 39.7 秒 | 1 个新文件 | SUCCESS |
| 同会话下一轮读取后补充同一 Skill | `35979668-4d2d-4c59-975c-d1c9a49a1ca6` | 77.0 秒 | 1 个更新文件 | SUCCESS |
| 独立会话仅打招呼，无可沉淀经验 | `1405b14b-7555-492e-a274-30f2bc21d4bb` | 14.0 秒 | 0 | NOT_NEEDED |

三次复盘均为 SUCCESS。真实生成 `release-health-verification/SKILL.md`，下一主任务成功调用 `skill_tool` 和 `skill_read_tool`；复盘补充同一文件，保留“连续三次健康探测成功且版本已恢复才能宣布恢复”的约束。打招呼场景未修改文件。检查实际内容、注册状态及工具 observation，未仅凭模型自述判定。

- 测试进程把间隔设为 1、超时设为 240 秒，最多仍为 6 步。生产配置逐项复核仍为 5/6/90，无需恢复或手工改回。最终三次复盘均少于 90 秒，但不承诺生产环境每次都能在该预算内完成。
- 三个主 Run 均 COMPLETED；工作记忆原生消息与 ReAct 快照一致（允许数据库补来源 metadata）。后台 review_id 未进入主 Run/LLM/tool/Runtime Event/Artifact 账本，fork request_id 未写主 memory_message。主 Run 服务层 Replay 非空，后台 Replay 为空。未进行浏览器或 SSE 断线/重连验收。
- 本轮真实测试及两个定向回归类合计 **12 项，0 失败、0 错误、0 跳过**：1 项真实测试内含上述三场景，另有 11 项离线回归。整组约 218 秒，Spring 测试上下文已退出，无常驻测试服务。
- SQL 编码和精确注释断言补齐后，重新编译全部测试源码，并复跑上述两个离线类 **11 项全通过**；注释修复以实际数据库专项查询核验，没有重复消耗模型运行三场景。OpenSpec strict 校验与 `git diff --check` 通过。
- 初次 90 秒预算曾遇模型首请求长时间等待，另有上游 502 由既有重试恢复；因此测试使用 240 秒预算。超时/网络波动是实际运行边界，没有修改生产预算或为成功放松终态检查。
- 测试结束已定向清理本次临时 Skill 根及测试会话，外部复核相关十张表测试记录均为 0；保留新表和本地证据，不删除用户 Skill。
- 最终会话为 `skill-review-live-c4d5734e-4b15-4df6-b11a-ca4454d7dbdc` 和 `skill-review-empty-c4d5734e-4b15-4df6-b11a-ca4454d7dbdc`。证据保存在本地 `temp_work/memory-skill-review-live-evidence.json`、`temp_work/memory-skill-review-live.log`，包括主 Run、内容前后版本、审计终态、精确注释核验及清理计数；测试行清理后可据此回顾，不应再把已清理的标识作为在线查询入口。

```powershell
mvn -o -pl ai-agent-station-study-app -am test '-DskipTests=false' '-Dtest=SkillReviewLiveTest,SkillReviewIsolationTest,BackgroundSkillReviewServiceTest' '-Dmemory.skill.review.live=true' '-Dsurefire.failIfNoSpecifiedTests=false' '-DfailIfNoTests=false' -q
```

## 属于本阶段但尚未完成的任务及完成条件

本阶段实施任务为 22/22，真实闭环及 task 6.4 已取得证据，用户已明确下令提交当前阶段。当前没有继续阻塞本阶段提交的实施或验证任务；推送、合并、归档及后续开发按用户另行指令执行。下文阶段外问题和验证范围仍需保留，不能因批准提交而扩大已验证结论。

## 执行中发现但不属于本阶段解决范围的问题

- 成功计数和队列为进程内状态，重启重置、不补跑；进程崩溃或终态审计保存失败可能遗留 RUNNING。本阶段没有持久队列或跨重启恢复。
- 超时取消不保证底层模型请求立即硬中止；模型返回后和新工具执行前会检查取消，已进入短文件操作的写入允许完成并计入结果。已成功文件写入不回滚。
- 沉淀内容由模型判断，允许无变更，本轮有限场景不能保证所有任务的经验提炼质量。已有主 Run 使用的 schema 不动态更新；刷新后由下一次构建的工具集合发现。
- 稳定偏好/身份治理、RAG、SummaryAgent 重复终答、Plan-Execute、通用 Workspace/子 Agent 平台、跨系统事务及 Skill 审批/版本管理均不在本阶段范围。

## 已修复且不应重复挂账的中间故障

- 首轮离线测试两处 Mockito 重设行为时触发旧 Answer，出现空上下文或旧异常；改用 doReturn/doAnswer 后复跑通过。这是测试夹具问题，不是运行时功能缺陷。
- SQL 静态检查脚本曾把字段数预期写为 22，实际为 21；更正预期并逐字段匹配实体后通过，未缺少 SQL 字段。
- ToolRunner 直接 prepareResolved 入口的权限拒绝分类已调整到 Ledger 建立之前，避免误报为账本故障，拒绝与隔离测试已通过。
- 2026-10-21 真实跨轮次验证发现，数据库 hydrate 后多条消息共享 `List.of()` 空集合，Fastjson 兼容序列化生成异常 `$ref` 文本，导致第二轮复盘在快照阶段被跳过。快照消息、工具 schema 及 fork 再复制统一禁用引用检测，以值序列化；主记忆投影和数据库结构没有改变。新增数据库消息投影→hydrate→snapshot→fork 的定向回归，避免仅靠新会话消息验证。
- 同日真实模型曾完成文件写入和刷新但返回空终答，审计正确标记 FAILED/review_incomplete；已补清内部完成说明的提示词约束，不放松有效终答校验。对应失败日志及审计证据保留于本地 `temp_work/memory-skill-review-live-empty-final.*`。

- Windows 下真实测试的 SQL 加载最初采用默认字符集，导致表及字段 COMMENT 乱码。已显式设置 UTF-8，按源 SQL 原字段定义修正实际表注释；未删除表或业务数据。校验由“包含中文”改为与源 SQL 的 21 个字段及表注释逐字相等，数据库专项复核通过。

## 后续继续入口

先阅读本文件、`docs/memory-upgrade-roadmap.md` 和 `openspec/changes/add-memory-skill-review/`。当前阶段已获提交授权，后续行动等待用户指令；本阶段没有授权顺带修改 SummaryAgent、补偏好存储或建设子 Agent 平台。
