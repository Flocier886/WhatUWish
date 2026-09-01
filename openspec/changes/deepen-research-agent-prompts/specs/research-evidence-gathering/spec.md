## MODIFIED Requirements

### Requirement: 受控的 Python 内部研究 Agent

系统 MUST 在 Python `research_gather_tool` 内使用由 `ResearchBrief` 驱动的、版本化且可校验的研究工作状态。内部 LLM MUST 在固定的 `plan`、`select`、`ground` 和可选 `review` 节点执行结构化判断；每个节点 MUST 接收完整的阶段方法、输入字段语义、质量门槛、反例和保守失败规则。研究策略 MUST 在后续节点中传递，而不是只保留一次性查询文本。

#### Scenario: 计划策略持续进入后续研究阶段

- **WHEN** 内部 LLM 为主题和问题生成 `ResearchPlan.v2`
- **THEN** 计划包含按问题划分的信息缺口、研究维度、优先来源类型、时效要求与互补查询目的
- **AND** 来源选择、证据映射和充分性复查均接收与其相关的研究策略
- **AND** Python 拒绝无效问题索引、超预算查询、重复查询和不受支持的策略枚举

#### Scenario: 用户未提供显式研究问题

- **WHEN** 调用仅提供主题而没有 `questions`
- **THEN** Python 构建明确标记为通用研究范围的 `ResearchBrief`
- **AND** 模型仍可在预算内规划定义、当前状态、机制或局限等相关维度
- **AND** 工具不得把该默认范围表述为用户的原始问题或最终结论

### Requirement: 基于方法的来源选择与证据映射

系统 MUST 让内部 LLM 以问题缺口和研究策略选择互补来源，并将每条可用证据表示为局部主张、可定位摘录、证据类型、研究维度和关系标记。Python MUST 验证可确定的来源、预算、quote 定位和去重约束；它不得将结构合法的模型输出误标为已证实结论。

#### Scenario: 候选来源形成互补证据组合

- **WHEN** 候选集包含多个相同主题但来源角色不同的页面
- **THEN** 来源选择优先按直接相关性、原始/官方/标准来源、时效性、可识别机构线索、互补覆盖、来源多样性和 Provider rank 组成组合
- **AND** 每个被选 sourceId 说明其覆盖的问题、研究维度和来源角色
- **AND** `publishedAt`、domain、snippet 和 Provider rank 只作为线索，模型不得把它们虚构为权威性或真实性事实

#### Scenario: 主张超出可定位摘录

- **WHEN** EvidenceMapping 的 claim 将相关性升级为因果、忽略 quote 的限定条件、拼接多来源，或无法由对应 quote 直接支持
- **THEN** 该条目不得进入最终 evidence manifest，或被标记为受控证据不足
- **AND** 工具 observation 和 limitations 明确保留证据缺口，不补写常识性结论

#### Scenario: 发现相互冲突的来源

- **WHEN** 已抓取来源针对同一问题给出相反的可定位表述
- **THEN** EvidenceMapping 使用 `contradicts` 标记关系，SufficiencyReview 记录冲突是否仍未覆盖
- **AND** 工具不得在 evidence 收集阶段自行裁决唯一结论或生成最终报告段落

### Requirement: 按问题覆盖矩阵进行有限复查

系统 MUST 通过 `SufficiencyReview.v2` 对每个研究问题检查直接证据、来源类型、时效、冲突和剩余缺口。补充搜索 MUST 仅在一次检索能够填补明确缺口且剩余预算允许时执行。

#### Scenario: 证据充分时停止

- **WHEN** 每个相关问题已有满足计划要求的直接证据，且没有显著时效或冲突缺口
- **THEN** review 返回 `finish` 和按问题说明的 stop reason
- **AND** 工具不为追求更多链接进行无边际价值补搜

#### Scenario: 明确缺口触发一次补搜

- **WHEN** review 识别到特定问题缺少官方/原始证据、时效资料或冲突来源，且搜索和抓取预算仍可用
- **THEN** 它最多返回一个带有缺口理由的 supplementary query
- **AND** Python 只执行一次并继续应用查询、来源和 evidence 验证边界

### Requirement: Python 研究实现可维护性与提示词回归

系统 MUST 为 Python 研究模型、提示词构造、阶段运行器和服务编排提供必要的简体中文 docstring 与解释性注释。系统 MUST 通过离线测试锁定 prompt 的阶段方法与工作状态传递，并通过独立真实模型验收评估实际研究质量。

#### Scenario: Java 主开发者维护 Python 工作流

- **WHEN** 维护者阅读 `app/research` 的模型、提示词、阶段运行器与服务代码
- **THEN** 能从中文 docstring 和复杂逻辑注释理解每个对象的职责、输入输出边界、状态转移和验证理由
- **AND** 注释不重复显而易见的赋值或语法行为

#### Scenario: Prompt 回归测试

- **WHEN** 提示词模板、schema 或阶段 payload 被修改
- **THEN** 离线测试验证每个阶段仍包含系统边界、研究方法、动态输入语义、质量门槛和保守失败策略
- **AND** 测试验证计划策略、语言、来源日期、覆盖状态和安全 schema 修复信息会被传递
- **AND** 测试不得把 mock/schema 成功误称为真实模型研究质量验收
