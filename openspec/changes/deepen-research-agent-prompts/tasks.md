# 深化研究证据 Agent 的提示词与工作状态任务

## 进度

### 2026-07-29 apply 记录

- [x] 已完成 v2 内部状态、完整 Prompt Factory、阶段安全修复、服务编排与离线质量回归。
- [x] 已验证 Java/前端稳定消费边界未改为 Python 内部 schema；真实模型验收仍待配置外部服务后执行。

- [ ] 1. 建立版本化研究状态与 Python 可读性基础
- [ ] 2. 重构完整的阶段 Prompt Factory
- [ ] 3. 将研究策略接入工作流与验证逻辑
- [ ] 4. 建立质量回归与真实模型验收材料
- [ ] 5. 文档、回归与验收

## 1. 建立版本化研究状态与 Python 可读性基础

- [ ] 1.1 审计 `ResearchRequest`、`ResearchPlan.v1`、`SourceSelection.v1`、`EvidenceMapping.v1`、`SufficiencyReview.v1`、manifest 和当前 Java 消费字段，记录仅 Python 内部升级、外部输出保持稳定的边界。
- [x] 1.2 新增 `ResearchBrief` 及其确定性构建逻辑，处理问题缺省、语言策略、交付边界、预算和不可信外部文本语义。
- [x] 1.3 设计并实现 `ResearchPlan.v2`、`SourceSelection.v2`、`EvidenceMapping.v2`、`SufficiencyReview.v2` 的 Pydantic 模型、枚举、最大长度和 schema 名称。
- [x] 1.4 将必要的计划策略、来源角色、研究维度、coverage 与 conflict 状态写入 manifest；保持 `researchSummary`、`researchTrace`、artifact 与 Java/前端契约不变。
- [x] 1.5 为 `models.py`、`service.py`、`stages.py`、`prompts.py`、`research_gather.py` 中的 public 对象和复杂状态转换补充简体中文 docstring/注释，并执行一次注释可读性审查。

## 2. 重构完整的阶段 Prompt Factory

- [x] 2.1 将现有 `stage_prompt` 重构为明确分段的 `ResearchPromptFactory` 或等价轻量实现，固定生成系统边界、交付边界、阶段目标、方法、输入解释、质量门槛、反例和输出自检。
- [x] 2.2 编写 Plan 阶段完整方法：问题维度识别、来源类型策略、时效性、语言互补、查询多样性和预算优先级；将其映射到 `ResearchPlan.v2` 输出。
- [x] 2.3 编写 Select 阶段完整方法：直接相关性、原始/官方/标准来源、时间、机构线索、互补覆盖、来源多样性、Provider rank 的优先级及禁止权威性臆断规则。
- [x] 2.4 编写 Ground 阶段完整方法：局部主张边界、quote 直接支持、限定语、类型、关系、冲突与禁止跨来源拼接/因果夸大/常识补写规则。
- [x] 2.5 编写 Review 阶段完整方法：逐问题覆盖矩阵、来源类型缺口、时效、冲突、补搜边际价值和受预算停止规则。
- [x] 2.6 将 schema 修复从通用文本升级为安全的字段级、阶段专属修复指令，禁止回显完整 prompt、正文、原始响应或密钥。

## 3. 将研究策略接入工作流与验证逻辑

- [x] 3.1 调整 `ResearchGatherService`，使 ResearchBrief 和 plan strategy 在 select、ground、review 的 payload 中连续传递，并保持每阶段至多一次正常 LLM 调用与最多一次 schema 修复。
- [x] 3.2 扩展查询验证：校验 question/dimension/source intent、去除同义重复、限制预算内优先覆盖，并记录受控限制说明。
- [x] 3.3 扩展选源验证：校验来源角色、问题覆盖、枚举、重复、preferred domains、域名多样性和预算；将模型选择理由与 Python 拒绝理由分离保存。
- [x] 3.4 扩展 evidence 验证：校验 claim/quote/source/question/dimension/relation、quote 定位、重复 evidence 和冲突信息；不得让未验证条目进入 manifest。
- [x] 3.5 扩展 review 执行：根据 coverage matrix 只允许一次有明确缺口理由的补搜，保留 finish/stop reason、缺口和冲突事实。
- [x] 3.6 检查总上下文分配与 observation/structured/ledgerFacts/artifact 分层，确保丰富 prompt 和工作状态不会让网页正文、prompt 或原始响应进入 Java/前端投影。

## 4. 建立质量回归与真实模型验收材料

- [x] 4.1 为 Prompt Factory 新增离线契约测试，覆盖所有阶段的固定段落、字段语义、质量门槛、反例和失败策略。
- [x] 4.2 为 ResearchBrief、v2 plan、来源组合、局部 claim、冲突、coverage matrix、补搜停止和字段级修复新增 mock LLM/mock Provider/mock Fetcher 工作流测试。
- [ ] 4.3 新增质量反例测试：同义查询、候选外 sourceId、来源权威性臆断、超出 quote 的 claim、忽略限定语、跨来源拼接、未标冲突和无边际价值补搜。
- [x] 4.4 新增安全回归：prompt、原始模型响应、网页全文、Provider payload、密钥与本地 storage ref 不得进入 trace、manifest 受控投影、observation、ledgerFacts 或 Java 展示路径。
- [ ] 4.5 编写三类真实模型验收场景和人工评分表：技术规范、时效事实、冲突主题；明确 mock 成功不等于质量验收。

## 5. 文档、回归与验收

- [x] 5.1 更新 Python README 与研究设计文档，说明 v2 内部状态、prompt 方法、预算、注释边界和真实模型验收步骤。
- [ ] 5.2 执行 Python 全量测试、受影响 Java 模块编译/定向测试、前端类型检查与 `git diff --check`；确认 Java/前端外部契约未因内部 schema 升级改变。
- [ ] 5.3 在配置真实 Tavily 和 Research LLM 后执行三类真实验收，保存不含密钥和原始 prompt 的结果摘要；若模型质量不达标，基于评分表继续迭代而非将变更错误标记完成。
