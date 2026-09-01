## MODIFIED Requirements

### Requirement: 阶段专属的研究 Prompt 与 Python 验证

系统 MUST 为 Planner、来源选择、证据归因、常规覆盖复查、零证据恢复和证据包写作分别维护可单独审查的场景专属 Prompt。每个 Prompt MUST 明确系统边界、该节点唯一职责、动态输入字段语义、研究方法、质量门槛、反例、保守失败策略、JSON 输出契约与提交前自检。Python 验证 MUST 保留对预算、候选集合、来源类型、域名多样性、quote 定位、重复和补查边际价值的最终裁决；Prompt 不能替代这些硬约束。

#### Scenario: Planner 为报告级材料生成互补查询
- **WHEN** Planner 根据研究问题、语言、时间性、偏好域名和有效预算构建计划
- **THEN** Prompt MUST 要求其优先覆盖定义、机制、当前状态、比较、风险或限制等真正相关维度，并生成互补而非同义改写的查询
- **AND** Python MUST 拒绝超预算、重复、越界问题索引或与问题策略不一致的计划结果

#### Scenario: 来源选择面对多 Provider 候选
- **WHEN** 来源选择 Prompt 接收来自多个搜索 Provider 的候选以及每个来源的 URL、摘要、日期线索、Provider 线索和策略
- **THEN** Prompt MUST 按直接相关性、原始/官方/标准来源、时效、可识别机构、互补覆盖、域名多样性和 Provider rank 的顺序判断
- **AND** Prompt MUST 明确日期、域名、摘要和 Provider rank 只是线索，不得虚构真实性或权威性结论

#### Scenario: 零证据复查不编造恢复动作
- **WHEN** 累计 evidence 为空且输入包含候选、选择、抓取和校验失败摘要
- **THEN** 零证据恢复 Prompt MUST 只在存在明确失败类别、剩余预算和不重复补查方向时输出 `supplement_search`
- **AND** 不存在边际价值时 MUST 输出 `finish` 及具体停止原因，Python MUST 再次验证该决定

### Requirement: 提示词和工作流质量回归

系统 MUST 以离线测试锁定每个节点 Prompt 的边界、方法、输入语义、质量门槛、反例和失败策略，并测试显式查询、多 Provider 候选、空选源、零证据、Reader 回退和精确阶段事件。Mock/schema 成功 MUST 不被描述为真实模型研究质量验收。

#### Scenario: Prompt 或状态结构被修改
- **WHEN** 修改任一研究 Prompt、研究模型或阶段 payload
- **THEN** 回归测试 MUST 证明受影响 Prompt 仍包含完整的方法与失败策略，且动态事实不会把网页全文、原始 prompt、原始模型响应或密钥带入对外协议
- **AND** 回归测试 MUST 覆盖至少一个失败恢复路径，而不只覆盖理想成功路径
