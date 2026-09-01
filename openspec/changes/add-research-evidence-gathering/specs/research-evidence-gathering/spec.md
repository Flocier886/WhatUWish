## ADDED Requirements

### Requirement: 受预算约束的研究证据收集

系统 MUST 通过 Python Tool Runtime 提供 `research_gather_tool`。调用方至少提供研究主题；工具 MUST 在服务端校验有效查询、搜索数量、每次结果数量和抓取数量预算，且调用参数不得突破部署侧硬上限。

#### Scenario: 有限预算的研究收集成功

- **WHEN** ReAct 以有效主题、最多 2 次搜索、每次最多 3 个候选和最多 2 个抓取调用工具，且 Search Provider 可用
- **THEN** 工具仅执行许可数量内的搜索与抓取，返回实际预算消耗、候选来源、选择来源与抓取结果
- **AND** ReAct 获得包含来源摘要、限制和后续建议的可读 observation

#### Scenario: 调用参数超出限制

- **WHEN** 调用方传入无效主题、空查询集合，或请求超过服务端允许的搜索/抓取预算
- **THEN** 工具不发出超预算网络请求，并返回 `research_request_invalid` 或经收紧后的有效预算
- **AND** 返回内容不得通过占位来源伪装执行成功

### Requirement: 受控的 Python 内部研究 Agent

系统 MUST 在 Python `research_gather_tool` 内使用正式配置的 LLM 执行版本化、结构化的 `ResearchPlan.v1`、`SourceSelection.v1`、`EvidenceMapping.v1` 和可选 `SufficiencyReview.v1` 决策。内部 LLM MUST 不能直接发起网络访问、写入 artifact、修改预算或直接生成面向用户的最终报告；所有输出 MUST 经 Python schema、sourceId、预算和正文定位校验后才能驱动下一阶段。

#### Scenario: LLM 规划和来源选择被约束执行

- **WHEN** 内部 LLM 生成查询计划和待抓取来源选择
- **THEN** Python 仅执行未超过有效预算的查询，且只抓取候选集合中已验证的 `sourceId`
- **AND** LLM 输出的新 URL、重复 sourceId、超长查询或超预算选择会被拒绝、收紧或记录为受控阶段失败

#### Scenario: 证据摘录不可在正文中验证

- **WHEN** 内部 LLM 给出的摘录不能在对应的受控抓取正文中定位
- **THEN** 该摘录不得进入 evidence manifest
- **AND** 工具在研究 trace 和限制说明中记录此来源的证据映射未验证，而不是补写或猜测摘录

#### Scenario: 内部模型未配置或返回无效结构

- **WHEN** Python 缺少必需的研究模型配置，或模型在有限重试后仍无法返回有效 schema
- **THEN** 工具返回 `research_llm_not_configured`、`research_llm_request_failed` 或 `research_llm_response_invalid` 的可读语义
- **AND** 已经发生且可用的搜索/抓取事实仍按部分成功规则保留，不暴露密钥、完整 prompt 或原始响应

### Requirement: Python 正式研究模型配置层

系统 MUST 为 Python 内部研究 Agent 提供正式、可测试的 LLM 配置层。配置 MUST 由 Python 进程的部署环境/密钥注入提供，能够与 Java 主模型使用同一部署级 Provider、模型和密钥来源，但 Java MUST NOT 在任何工具请求、metadata、SSE、ledger 或日志中向 Python 传递有效 API key。

#### Scenario: Java/Python 使用同源部署配置

- **WHEN** Java 主 Agent 和 Python 研究 Agent 被部署为使用相同的 OpenAI-compatible Provider 配置
- **THEN** Python 通过 `ResearchLlmSettings` 解析自身的 `RESEARCH_LLM_*` 或受控兼容回退环境变量完成模型调用
- **AND** 两个进程不读取对方的运行时内存、YAML 或数据库配置，也不通过 HTTP 工具请求交换密钥

#### Scenario: 配置和日志不泄漏凭证

- **WHEN** Python 解析研究模型配置或执行内部模型调用
- **THEN** 测试、日志、`researchTrace`、Tool observation、artifact、SSE 和 Replay 均不包含 API key、Authorization header、完整 prompt 或原始模型响应

### Requirement: 可追溯且不夸大的来源证据条目

系统 MUST 为每个搜索候选和选中抓取目标形成稳定来源条目，包含规范 URL、标题、域名、查询关联、Provider/rank、选择状态、抓取状态和受控错误或摘录。工具 MUST 区分“成功抓取”“不可访问/不允许”“未选择”和“证据不足”，不得把关键词匹配或 Provider 排名表述为事实结论。

#### Scenario: 部分来源无法抓取

- **WHEN** 至少一个选中 URL 因安全校验、超时、非文本 MIME 或上游失败而不可抓取，另一个来源成功抓取
- **THEN** 工具保留两条来源的状态和受控失败信息，并返回部分成功结果
- **AND** 成功来源的证据仍可进入 manifest，失败来源不会被伪装成可用证据

#### Scenario: 重复候选来源

- **WHEN** 多次查询返回规范化后相同的 URL
- **THEN** 工具在选择和抓取预算中仅将其作为一个来源处理，并保留其关联查询和去重事实

### Requirement: 研究证据清单 artifact

系统 MUST 在至少存在可记录研究事实时生成版本化 `research_evidence_manifest.v1`，并通过既有标准 artifact storage、Artifact Runtime Registry 和 artifact ledger 登记为真实 artifact。manifest MUST 包含主题、实际查询、预算、来源条目、摘录预算/截断说明、失败或限制和生成时间。

#### Scenario: 证据清单可在同一 Run 中使用

- **WHEN** `research_gather_tool` 成功完成或部分成功完成
- **THEN** 返回中包含真实 manifest artifact 的 `artifactId` 和 `storageKey`
- **AND** 下一步 ReAct 可见受控 artifact 摘要，并能通过既有 `artifact_read` 按需读取
- **AND** Java ledger 记录工具调用和 artifact 关联，但不保存 manifest 全文

#### Scenario: manifest 持久化失败

- **WHEN** 已完成查询或抓取，但 artifact storage 无法写入 manifest
- **THEN** 工具返回 `research_manifest_save_failed`，并明确说明研究事实未形成可复用交付物
- **AND** 不得返回虚假的 artifactId、storageKey 或成功 artifact 引用

### Requirement: 版本化研究展示投影

系统 MUST 为成功、部分成功和失败的研究证据收集结果提供可回放的展示投影。投影使用 `presentation.kind = research_evidence_summary.v1`，只暴露主题、预算汇总、来源/抓取计数、限长限制说明和 artifact 引用。

#### Scenario: 实时与历史展示一致

- **WHEN** 用户查看正在运行的研究收集工具调用，或在同一 session 中回放该 Run
- **THEN** 实时 SSE 与 Replay 返回相同版本语义的研究摘要投影
- **AND** 前端无需依据工具名称或解析 observation 文本来恢复研究摘要

#### Scenario: 内部阶段事实可回放但不伪装实时流

- **WHEN** `research_gather_tool` 执行完成并返回 `researchTrace.v1`
- **THEN** Java ledger 和 Replay 可获取阶段名称、状态、耗时、计数、模型别名和重试摘要
- **AND** 当前同步 Python Tool 协议不向前端伪造逐阶段实时 SSE
- **AND** prompt、原始模型响应、token 明细和内部推理不进入该阶段事实；它们属于后续 Python 内部 LLM Ledger 能力

#### Scenario: 受保护内容不出现在展示投影中

- **WHEN** 搜索 Provider 或抓取器返回原始响应、完整网页正文、凭证或本地路径
- **THEN** 它们不得出现在 `presentation.data`、默认 SSE 或 Replay DTO 中
