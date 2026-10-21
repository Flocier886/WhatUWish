## ADDED Requirements

### Requirement: 成功轮次按间隔后台复盘

系统 SHALL 在主 ReAct 成功收尾且具有有效终答后，按同会话成功轮数达到配置间隔调度后台 Skill 复盘；默认间隔 5 轮、最多 6 步、超时 90 秒。调度 SHALL 使用进程内计数、同会话防重入和有界执行资源，调度异常不得改变主任务结果。Skill 复盘不依赖 userId、owner 或偏好记忆存储。

#### Scenario: 达到成功轮数间隔
- **WHEN** 同一会话第 5 个有效成功轮次结束且未有复盘运行
- **THEN** 系统复制该轮 ReAct 快照并后台调度一次复盘，用户交付不等待复盘结束

#### Scenario: 未成功或未达到间隔
- **WHEN** 主任务失败、ReAct 步数耗尽、没有有效终答或成功轮数未达到间隔
- **THEN** 系统不为该条件触发复盘，失败或无效轮次不增加成功计数

#### Scenario: 关闭或执行资源繁忙
- **WHEN** 复盘关闭、Skill runtime 不可用、同会话已有复盘或队列已满
- **THEN** 系统受控跳过且不改变主任务的成功状态，功能关闭时不启动模型调用或写复盘记录

### Requirement: 复盘复用主 ReAct 并隔离副作用

系统 SHALL 通过具名单次运行模式复用现有 ReAct 循环；模式 SHALL 集中控制持久化、压缩、事件和递归调度边界。后台复盘 SHALL 使用独立可变上下文和调用标识，不改变主会话工作记忆、主 Run/LLM/tool Ledger、Live/Replay 或结果交付，不调用 SummaryAgent，不再次调度复盘。主运行默认行为 MUST 保持现状。

#### Scenario: 复盘产生模型与工具消息
- **WHEN** 复盘运行多个 think/act 步骤并产生 assistant/tool 消息
- **THEN** 消息仅加入复盘内存，不增加或压缩主会话数据库消息，不新增主运行事实或用户事件

#### Scenario: 主流程同时继续执行
- **WHEN** 后台复盘与后续主请求并行
- **THEN** 两者的消息、工具调用上下文和运行模式独立，主请求继续先持久化再追加工作记忆并保留 Ledger 与工具并发行为

#### Scenario: 复盘自身结束
- **WHEN** 复盘成功、失败或预算耗尽后结束
- **THEN** 系统只记录本次独立复盘结果，不进入主工作流收尾或再次调度复盘

### Requirement: 使用触发时快照及运行时工具白名单

系统 SHALL 使用 SummaryAgent 之前的 `reactMemorySnapshot`、父 ReAct 冻结 system 和工具定义快照，在尾部追加 Skill 复盘指令。模型可见 schema 与实际执行权限 SHALL 分开控制；后台仅允许 Skill 发现、读取及受控写入/编辑，所有其他工具必须在执行前拒绝。后台工具批次 SHALL 按模型调用顺序串行执行并保留 call id 关联。

#### Scenario: 主上下文在调度后变化
- **WHEN** 主请求结束后消息对象、工具上下文或下一轮会话发生变化
- **THEN** 后台仍使用触发时的独立快照，不包含 SummaryAgent 附加消息或下一轮用户输入

#### Scenario: 模型请求执行历史中的业务工具
- **WHEN** 复盘模型调用白名单之外的 Rich Tool、MCP、旧记忆查询或脚本执行工具
- **THEN** 工具不执行且不建立主 Ledger 事实，复盘收到明确拒绝 observation

#### Scenario: 同批次包含读取和编辑
- **WHEN** 复盘模型在同批次发出有顺序依赖的 Skill 文件调用
- **THEN** 系统按调用顺序执行并有序追加 TOOL 消息，主 ReAct 原有并发策略不变

### Requirement: 沿用 master 的 Skill 沉淀规则

复盘指令 SHALL 沿用 master 的优先顺序：修补已使用 Skill、扩展已有同类 Skill、补充辅助文件、最后新建类别级 Skill。指令 SHALL 排除临时任务进度、TODO 和单次会话流水，允许无可复用经验时不写文件，并不包含偏好提取或压缩前 flush 职责。

#### Scenario: 已有合适 Skill
- **WHEN** 会话中存在对已使用或同类 Skill 有价值的可复用经验
- **THEN** 复盘先查看已有内容并优先进行补充，不默认创建重复 Skill

#### Scenario: 无可沉淀内容
- **WHEN** 当前对话没有新的可复用方法
- **THEN** 复盘可直接正常结束，记录实际文件变更数为零，不强制生成 Skill

### Requirement: Skill 库受控写入与编辑

系统 SHALL 提供仅复盘可执行的 Skill 文本写入和精确编辑工具，支持新建尚未注册的包及 scripts/references/templates。文件路径 MUST 被限制在配置 Skill 库和对应包内，UTF-8 写入受长度限制。编辑 SHALL 沿用 master 的先读后改、内容变化检查、唯一匹配和显式 replace_all；并发编辑检查与写入必须在短临界区内完成。工具只有落盘成功才可返回成功，并提供有信息量的 observation。

#### Scenario: 新建尚未注册的 Skill
- **WHEN** 复盘写入新包的 SKILL.md 及辅助文件
- **THEN** 系统可在配置根下创建包，并允许复盘后续读回该包；不因注册表尚无条目而拒绝合法文件操作

#### Scenario: 文件未经读取或已变化
- **WHEN** edit 尚未读取文件，或文件在读取后内容发生变化，或 old_string 匹配不唯一且未显式 replace_all
- **THEN** 工具返回具体失败原因，原文件保持不变，模型可重新读取后修正

#### Scenario: 路径越界或落盘失败
- **WHEN** 参数使用根外路径、符号链接/junction 越界、超长文本或文件写入失败
- **THEN** 工具拒绝或返回具体错误，不报告已保存，不登记虚假变更

#### Scenario: 后台写入正常成功
- **WHEN** 新 Skill 或辅助文件成功保存
- **THEN** observation 包含包名、相对路径、变更类型及写入信息，不登记用户交付 Artifact 或发送 file SSE

### Requirement: 刷新注册表并验证后续可用性

系统 SHALL 根据工具实际文件变更刷新 Registry，并校验相关 Skill 的注册结果；正常结束、失败或超时但已有部分写入时均必须处理实际变更。文件已写与 Skill 可被后续任务使用 SHALL 分别记录，不能用模型自述或偏好条目数量代替验证。

#### Scenario: 新 Skill 注册并在下一任务使用
- **WHEN** 新包有效且复盘刷新完成
- **THEN** 后续主 Run 的 Skill 发现结果包含它，现有读取工具可读取内容，当前在途 Run 不被强制改写 schema

#### Scenario: 写入成功但包无效
- **WHEN** 文件保存成功但 frontmatter 无效、缺必要字段或刷新失败
- **THEN** 记录具体文件变化及不可用原因，不把本次结果认定为有效沉淀成功

#### Scenario: 相同内容重复写入
- **WHEN** 工具写入的内容与原文件相同
- **THEN** 实际变更数不增加，复盘无变更不被当作失败

### Requirement: 有界执行与可解释失败

复盘 SHALL 遵守步数和超时预算，错误、超时、审计或刷新故障不得影响已成功主任务。取消后 SHALL 禁止新步骤和新文件写入；已开始的短文件操作可完成并必须计入实际变更。已成功写入文件不自动回滚，晚返回不得将 TIMEOUT 覆盖为 SUCCESS。

#### Scenario: 模型超时
- **WHEN** 复盘超过时间预算且模型请求稍后才返回
- **THEN** 系统取消复盘并禁止后续写操作，记录 TIMEOUT，主 Run 仍保持成功，晚返回不改写终态

#### Scenario: 失败前已写入部分文件
- **WHEN** 复盘已经成功修改一个文件，之后工具失败未恢复或预算耗尽
- **THEN** 系统保留实际写入、刷新及核验相关包，记录不完整结果，不宣称整次成功或所有文件已回滚

### Requirement: 独立复盘记录和中文可审查性

系统 SHALL 使用独立 `memory_skill_review_execution` 表记录来源标识、预算、状态、耗时、真实变更路径、刷新结果及限长错误。Skill 正文 SHALL 保留在文件库，记录不包含完整对话、模型原始响应或宿主绝对路径。建表、增量 SQL 的表和字段 SHALL 具有中文注释，关键对象和方法 SHALL 提供中文职责说明。

#### Scenario: 正常结束或没有变更
- **WHEN** 一次被实际执行的复盘结束
- **THEN** 可以依据独立记录区分成功有变更、成功无变更、失败及超时，并关联来源主 Run

#### Scenario: 无法建立执行记录
- **WHEN** 后台执行前数据库无法建立复盘记录
- **THEN** 系统跳过本次后台文件修改并记录日志，不影响主任务结果

#### Scenario: 部署与回退
- **WHEN** 已有库执行幂等建表脚本，或关闭复盘功能
- **THEN** 表字段中文注释可核验；关闭后不再启动复盘，既有 Skill 文件和主运行合同继续可用
