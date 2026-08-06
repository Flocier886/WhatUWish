# 调研与报告交付助手：主线决策与实现调研

## 文档目的

本文记录 2026-07-27 确定的阶段主线、对参考项目 `D:\JavaStudy\ai-agent-master` 的实现调研，以及当前项目进入实现前应遵守的边界。它是后续 OpenSpec 变更 `add-research-report-delivery-assistant` 的输入，不替代正式 proposal、design、spec 和 tasks。

## 当前实现基线（2026-07-29）

调研主线的第一项正式能力已经收敛为 `deep_search_tool`，而不是由主 ReAct 拼接搜索工具的 `research_gather_tool`。DeepSearch 将复杂调研留在 Python 内部的显式运行状态中：计划、检索、选源、抓取、quote 校验、覆盖复查和研究写作都在一次受控调用内完成；Java 当前只复用既有 Python 工具路由、受控 observation、通用 artifact 元数据和 tool ledger 链路。专属 Rich Replay 与流式阶段展示尚未进入实现范围。

本期交付的是带引用和限制说明的研究型 Markdown 与 `deep_search_report` artifact。它不是 `report_delivery_tool`，不生成 HTML、PPT 或模板化正式报告；也不新建专项 DeepSearch 数据表或 Python 完整 LLM Ledger。后两类能力必须等稳定协议、可见度策略和产品需求明确后独立演进。

## 主线决策

产品平台名称为“Agent 任务交付工作台”。本阶段首个面向用户的垂直能力为“调研与报告交付助手”。

它服务的任务是：用户给出主题、范围和交付要求，Agent 基于真实可访问来源完成搜索、抓取、证据整理、结论编写和报告交付。用户不仅获得一段最终文本，还可以看到本次 Run 的过程、来源处理、失败信息、报告 artifact 和证据清单 artifact，并在历史中回放这次工作。

后续“数据分析交付助手”应复用该平台的运行和交付边界，但其数据输入、计算过程和表格/图表产物另行设计。二者不应分别建立会话、日志、产物或历史系统。

```text
用户调研任务
    -> 研究目标与范围
    -> 检索、抓取、筛选、证据整理
    -> 带引用和置信度的报告结论
    -> 报告 + 证据清单 artifact
    -> Run 展示、session 历史和回放
```

## 参考项目调研

### master 的产品链路

`ai-agent-master` 已实现的是通用 Agent 工作台，而不是一个只针对调研报告的硬编码 Controller。它将调研交付拆在执行策略、工具、Skill、artifact 和 UI 工作区中：

1. `AgentDispatchService` 根据执行类型选择 ReAct、PlanSolve 或 Workflow 策略；复杂任务可进入 `PlanSolveAgentExecuteStrategy`。
2. `PlanSolveAgentExecuteStrategy` 在执行前注入 session 历史，由 `PlanningAgent` 生成和推进计划，`ExecutorAgent` 执行当前任务，`SummaryAgent` 依据任务结果和文件产物收口。
3. Python `deepsearch.py` 支持多搜索引擎、查询分解、结果去重、限时并发抓取和上下文截断；`web_fetcher.py` 会提取标题与最小元信息、优先抽取 Markdown 正文、过滤非文本内容，并控制内联正文长度。
4. Python `report.py` 使用前序搜索/分析文件生成 Markdown、HTML 或 PPT 报告。其报告提示词明确要求按来源引用、避免杜撰，并对结构和输出质量施加约束。
5. `github-deep-research` Skill 将 GitHub 调研整理为四轮工作流：GitHub API、发现、深入调查、深挖；它规定官方来源优先、事实交叉验证、冲突说明、内联引用、置信度和方法说明。
6. 运行中的文件通过 `ToolArtifactRegistry` 登记，历史通过 ledger/replay 投影恢复；前端提供会话侧栏、计划/任务工作区、文件列表和 Markdown/HTML/表格/图片等结果 Renderer。

这套实现值得吸收的部分是“证据先行、产物交付、过程可见”的链路，而不是其全部类和提示词。尤其不能把 master 的宽泛输出类型按钮、复杂 HTML 长提示词、旧 Controller 协议或整个 PlanSolve 内核直接迁入本项目。

### 应当吸收的设计

- 将复杂调研拆成显式阶段，而不是让模型一次性搜索、编造结论和输出报告。
- 来源按权威性排序，重要结论保留可点击引用；证据不足、来源冲突和抓取失败必须在最终结果中可见。
- 将报告和证据清单作为独立 artifact，而不是仅把它们留在 LLM 响应或工具 observation 中。
- 对网页正文、并发、超时和上下文长度设置预算，避免把全部网页正文塞入 LLM 或 SSE。
- 让前端依据稳定的领域/展示 DTO 渲染运行事实和产物，而不是按工具名猜测 JSON。

### 不应直接照搬的设计

- 首版不引入 PlanSolve、多 Agent、HTML/PPT 生成或专用可视化工作台。当前 ReAct Runtime 加研究 SOP 已足以验证用户价值。
- 首版不把任意网页抓取内容默认保存为 artifact。只有对报告结论有用的证据摘要、来源清单或用户明确需要保留的正文才应成为可复用产物。
- 首版不实现 artifact 本地路径直出、下载 URL、在线文件预览和授权模型；这些能力仍遵循现有交接文档，在后续独立版本处理。

## 当前项目的可复用基础

### 运行、历史和展示

- `RuntimeEventController` 已提供启动 Run、列出 session、读取 session 历史和读取单 Run 回放的 API；每次运行包含稳定的 `sessionId`、`runId`、`requestId`。
- `RuntimeAgentExecutionService` 将 Runtime Event API 请求调度到当前 ReAct 运行时。`RuntimeEventMapper` 已能投影 Run、LLM、tool、artifact 和完成/失败事实。
- 前端已有 session 侧栏、当前 Run 工作区、时间线、最终结论面板、artifact 引用列表和运行回放数据源。它适合作为调研工作台的共享外壳。
- `ArtifactRuntimeRegistry` 是单 Run 内 artifact 归属的事实源；`artifact_save`、`artifact_read`、ledger 和 replay 已形成正式闭环。

### 工具和 Skill

- Python runtime 已注册 `web_search`、`web_fetch`、`directory_list`、`file_search`、`file_read`、`file_write`、`json_extract`、`artifact_save`、`artifact_read` 与 `skill_script_runner`。
- `web_fetch` 已能抓取网页并提供标题、正文和有长度预算的 LLM observation；`artifact_save` 可持久化 Markdown/文本并返回稳定 `artifactId`、`storageKey`、摘要和文件元信息。
- Java Skill runtime 已支持 `skill_tool`、`skill_read_tool`、`skill_list_directory_tool`、`skill_glob_tool`、`skill_grep_tool`、`skill_script_runner_tool` 等 master-style 链路。

## 当前缺口和实现建议

### P0：真实检索与安全抓取

当前 `web_search` 的实现明确是占位返回，配置中也没有向 Agent 启用它。因此它不能作为调研产品的真实来源入口。调研助手开始前必须：

1. 接入一个可配置、可测试的真实搜索 Provider，并将其显式加入研究运行时的工具集合。
2. 让搜索 observation 包含标题、规范 URL、摘要、来源域名和必要的排序/可信度信息，便于 Agent 选择后续抓取目标。
3. 为 `web_fetch` 加入只允许 HTTP(S)、重定向后再次校验、拒绝本机/私网地址、响应体大小限制、文本 MIME 白名单、超时、失败原因和请求预算等安全与稳定性边界。
4. 只将限制后的摘要提供给 LLM；完整抓取内容应按需落入受控证据记录，而不应默认进入 SSE 或全部上下文。

### P0：研究证据和报告交付契约

首版应定义两个真实 artifact：

- `research_evidence_manifest`：来源条目、标题、规范 URL、抓取时间、内容摘要/哈希、来源质量、支持的结论点、失败或冲突说明。
- `research_report`：用户可阅读的 Markdown 报告，包含执行摘要、研究范围、关键发现、带 URL 的内联引用、局限性/置信度和参考来源。

报告正文中的事实必须可映射到证据清单；没有足够来源支持的内容必须标记为推断或不写入结论。报告和证据清单都应通过正式 artifact 链路保存，并关联其 source Run 与 tool invocation。

### P0：产品入口

当前 Runtime Event API 只暴露 `react-runtime` 一个通用 Agent。首版不需要复制一套 ReAct 内核，但需要在 Runtime Agent Catalog 或等价的产品编排层增加“调研与报告交付”运行配置：固定研究任务约束、最小工具白名单、最大来源/抓取预算、报告语言和 artifact 交付规则。

输入最少应包含研究主题；首版可以在自然语言中识别范围、时间边界、目标读者和语言。产品稳定后再考虑表单化字段，而不是先扩展大量 UI 控件。

### P1：Skill/SOP，而不是巨型深度调研工具

建议新增 `research-report-delivery` Skill，内容包括研究阶段、来源优先级、引用格式、冲突处理、证据清单 schema、Markdown 报告模板和完成前检查。Agent 应继续使用原生工具调用组合 `web_search -> web_fetch -> artifact_save`；不要把搜索、抓取、总结、报告和存储全部封装成不可观察的“deep_research”大工具。

如果纯 LLM 编排在证据结构化或报告格式校验上不稳定，再新增受控 Skill script，用于校验/归并证据清单或生成确定性报告骨架。脚本返回必须维持现有 `structuredOutput`、`llmObservation` 与 `generatedArtifacts` 约定。

### P1：展示投影

首版可以复用现有时间线、最终结论和 artifact 引用面板。只有当用户确实需要对来源进行浏览、过滤或对比时，再由后端提供版本化 `presentation.kind = research_sources` 一类展示投影；前端不得依据 `web_search` 或 `web_fetch` 的工具名直接猜测动态 JSON。

## 建议的首版验收

1. 用户给出一个有明确范围的调研主题，系统使用真实搜索来源而不是占位候选。
2. 至少两个来源被抓取或明确记录失败；最终报告的关键外部事实具有对应 URL 引用。
3. 运行页面显示 Run 状态、检索/抓取 observation、失败信息、最终结论和 artifact 引用。
4. 报告 artifact 与证据清单 artifact 可在同一 Run 的历史回放中被找到，并可追溯其来源工具调用。
5. 一个来源不可达、内容不支持或来源相互冲突时，Agent 不得编造结论；应在报告中说明限制或降低置信度。
6. 任何 artifact 正文、下载地址或本地 storageRef 均不通过 SSE 默认下发，也不由前端直接读取。

## 后续 OpenSpec 建议

以 `add-research-report-delivery-assistant` 创建独立变更，至少包含：

1. `proposal.md`：产品目标、非目标、用户问题和阶段范围。
2. `design.md`：研究运行配置、工具安全边界、来源/证据模型、artifact 归属、Runtime Event 展示投影和失败语义。
3. `specs/research-report-delivery/spec.md`：用户任务、来源证据、报告 artifact、历史回放和安全抓取的可验证需求。
4. `tasks.md`：先完成真实搜索与安全抓取，再完成研究 Skill/SOP、产品运行配置、artifact 交付、前端展示适配和真实 ReAct 验收。

在该变更完成前，不将数据分析、知识库、文件预览下载、长期记忆/RAG 或可视化工作流一并纳入。
