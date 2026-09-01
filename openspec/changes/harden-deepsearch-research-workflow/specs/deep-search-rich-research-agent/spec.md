## MODIFIED Requirements

### Requirement: 受约束且高质量的研究工作流

系统 MUST 以受预算、状态和结构化 schema 约束的 Python 工作流执行 DeepSearch。工作流 MUST 将计划、并发候选检索、来源选择、安全抓取、可定位证据校验、覆盖复查、零证据恢复和证据包整理视为职责不同的阶段，并通过阶段专属 Prompt 与 Python 验证共同保证研究质量。显式查询 MUST 仍得到完整且不自相矛盾的研究策略；模型不得自行创建网络请求、URL、artifact、无限循环或突破服务端预算。

#### Scenario: 显式查询不会在选源前自相矛盾
- **WHEN** 调用方提供一个或多个显式 `queries` 且未要求 Python 重写查询
- **THEN** Python MUST 为研究问题建立允许受支持来源类型的完整策略，并将显式查询作为待检索输入而非错误的固定来源判定
- **AND** 选源阶段 MUST 仅因候选不满足问题策略、预算、安全或去重规则拒绝来源，不得因显式查询自身的临时标签拒绝全部候选

#### Scenario: 一轮中存在多个计划查询
- **WHEN** Planner 或调用方在当前预算内提供多个不重复 `PlannedQuery`
- **THEN** 系统 MUST 以受 `search-concurrency` 限制的并发方式执行这些查询，并在提交前预留对应搜索预算
- **AND** 结果合并、来源 ID 和最终证据包 MUST 不依赖请求先后完成顺序

#### Scenario: 多轮研究按深度和缺口收束
- **WHEN** `researchDepth` 为 `quick`、`standard` 或 `deep`
- **THEN** 服务端 MUST 分别限制为最多 1、2、3 个研究迭代，并使用该深度对应的搜索、候选和抓取默认预算
- **AND** 调用方传入的预算只能进一步收紧这些限制，不能扩大服务端上限或产生无限研究循环

### Requirement: 零证据的受控恢复与保守结束

系统 MUST 在候选为空、选源为空、抓取全部失败或 quote 校验后证据为零时执行受控复查，而不是直接跳过 Coverage。若仍有迭代、搜索和抓取预算，系统 MUST 仅针对明确失败类别生成一个不重复的补查查询；若不存在安全且有边际价值的恢复动作，系统 MUST 以具体限制和稳定停止原因结束，且不得伪造结论。

#### Scenario: 选源模型返回空集但存在可抓取候选
- **WHEN** 候选来源存在、剩余抓取预算存在，但选源模型返回空 `selectedSources`
- **THEN** Python MUST 按稳定的受控后备策略选择有限数量候选并显式记录该后备原因
- **AND** 后备抓取结果仍 MUST 经过相同 URL 安全、正文提取和 quote 定位验证后才能形成证据

#### Scenario: 全部候选都无法形成证据
- **WHEN** 本轮候选、抓取或 quote 验证后累计证据仍为零
- **THEN** Coverage MUST 记录候选数、选择数、抓取失败类别和未覆盖问题，并决定受控补查或明确结束
- **AND** 最终结果 MUST 不再使用无法解释的泛化停止原因代替实际失败类别

### Requirement: 追加且精确的研究阶段事件

系统 MUST 以追加事实形式发出 DeepSearch 阶段事件，并以单调递增 sequence 保留事件顺序。事件 MUST 区分搜索开始/完成、来源选择完成、抓取开始/完成、证据验证完成和覆盖复查完成；`summary` 与 `data` 只能传递受限计数、迭代、失败类别和安全摘要，不得携带网页全文、完整 Prompt、原始模型响应、token 明细、密钥或本地绝对路径。

#### Scenario: 搜索与抓取的 Live 事件
- **WHEN** 某轮 DeepSearch 发起查询、获得候选并开始抓取已选择来源
- **THEN** 客户端 MUST 依次收到可区分的 `search_started`、`search_completed`、`source_selection_completed`、`fetch_started` 与 `fetch_completed` 追加事件
- **AND** 后续 Replay 消费者可以同时保留“开始”和“完成”事实，而不依赖用完成状态覆写开始状态

#### Scenario: 事件内容安全
- **WHEN** 某一搜索、Reader、抓取或 LLM 节点失败
- **THEN** 对外事件 MUST 仅包含受控错误类别和计数摘要
- **AND** 事件 MUST 不泄露请求认证、原始网页内容、内部 prompt、模型原文或存储绝对路径
