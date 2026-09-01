## ADDED Requirements

### Requirement: DeepSearch SHALL 使用单次可交付研究主链
系统 SHALL 对每次 DeepSearch 请求按 `topic`、显式 `questions` 和服务端深度预算执行 master 两步查询分析/拆分、并发搜索、候选去重、确定性来源排序、有界安全抓取、master reasoning 有限补查和一次来源综合。系统 MUST NOT 在新主链中恢复旧 Planner、LLM 选源、Ground quote 映射、Coverage 审查或 Gap 状态机。

#### Scenario: 标准研究请求完成搜索和交付
- **WHEN** 调用方提交含 topic 与 questions 的 standard DeepSearch 请求且搜索和抓取均返回材料
- **THEN** 系统按服务端 standard 预算完成一次搜索、抓取和综合，并保存带来源信息的 Markdown Artifact

#### Scenario: 深度档位不再增加模型研究轮次
- **WHEN** 调用方分别提交 quick、standard 和 deep 请求
- **THEN** 系统按 `quick/standard/deep` 允许最多 1/2/3 轮检索，且只在 master reasoning 判断材料不足时补查；每次请求最多执行一次最终来源综合 Writer

### Requirement: 已抓取来源 SHALL 在综合失败时继续交付
当至少一个公开来源已成功抓取而自动综合 Writer 失败、超时或返回不可用结果时，系统 SHALL 生成确定性的来源材料 Markdown Artifact，并以 `terminal_partial` 终态返回。该材料 MUST 包含研究范围、成功抓取来源的可识别信息和限制说明；系统 MUST NOT 因综合失败将已抓取材料重置为空。

#### Scenario: Writer 上游不可用但已抓取来源
- **WHEN** 搜索和抓取成功至少一个来源且 Writer 调用失败
- **THEN** 系统生成来源材料 Artifact、发送 Artifact 事件并返回带该 Artifact 的 `terminal_partial` 终态

#### Scenario: 长文本综合超时仍保留失败类别
- **WHEN** Writer 在单次来源综合预算内超时且至少一个来源已抓取
- **THEN** 系统以 `deep_search_writer_timeout` 作为受控失败类别写入 partial 终态和来源材料说明，并保留来源 Artifact；不得泄漏上游响应正文、密钥或 Prompt

#### Scenario: Writer 使用 master 核心 Prompt
- **WHEN** Writer 基于抓取来源生成研究摘要
- **THEN** 系统使用隔壁 master `deepsearch.yaml` 的 `answer_prompt` 经本项目占位符适配后的内容，而不得以独立缩略 Prompt 替代其写作规则

#### Scenario: 没有可交付来源
- **WHEN** 所有搜索 Provider 都不可用、没有候选来源或所有候选抓取失败
- **THEN** 系统返回受控失败或无来源限制结果，且不得伪造 Artifact、来源或研究结论

### Requirement: DeepSearch SHALL 保持 Rich Runtime 协议外壳
新 DeepSearch 调用 SHALL 保持 `deep_search_event.v1`、`deep_search_result.v1`、单调 sequence、版本化 presentation 和 Artifact 描述字段。新调用 MUST 至少发送研究开始、搜索结果、抓取结果、Artifact 创建和研究完成所需的阶段事实；Java Runtime MUST 能继续据此记录 Ledger、投影 Live SSE 并进行 History Replay。

#### Scenario: 新主链的流式调用
- **WHEN** DeepSearch API 成功执行一次研究
- **THEN** SSE 以严格递增 sequence 输出 progress/artifact/result，且终态 result 包含可访问的 Artifact 描述

#### Scenario: 历史旧阶段回放
- **WHEN** History Replay 读取含 `deep_search.source_selection.v1` 或 `deep_search.evidence_summary.v1` 的历史运行事实
- **THEN** 后端和前端仍能按既有受控投影展示该历史阶段

### Requirement: 新展示 SHALL 如实表述来源材料状态
对于新主链，搜索、抓取和完成阶段的 presentation、Runtime observation 及前端文案 SHALL 表述为候选来源、已抓取来源、研究材料或研究摘要。系统 MUST NOT 在未执行 quote 物理定位时宣称“已核验证据”。

#### Scenario: 来源综合降级完成
- **WHEN** DeepSearch 因 Writer 不可用生成来源材料包
- **THEN** 前端完成阶段和 Agent observation 显示来源交付及自动综合限制，而不显示已核验证据数量
