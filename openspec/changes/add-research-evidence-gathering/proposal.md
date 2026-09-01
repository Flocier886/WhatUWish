## Why

第一阶段已经让 Python Runtime 能够以真实 Search Provider 搜索公开网页，并以受控、可审计的方式抓取正文。现在的 ReAct 虽然可以手工串联 `web_search` 和 `web_fetch`，但每次都要由模型重新决定查询、选择来源、处理失败和整理证据；这些步骤缺少统一预算、稳定证据结构和可复用交付物。

第二阶段需要提供一个面向研究任务的 Rich Tool：`research_gather_tool`。它将有限、可追踪的检索与抓取编排为“研究证据收集”动作，生成可复用的证据清单 artifact，供外层 ReAct 判断是否补充证据、解释证据不足，或在下一阶段生成报告。

## What Changes

- 在 Python 正式 Runtime 新增带受控内部 Research Agent 的 `research_gather_tool`：包含正式 LLM 配置层、结构化查询规划、候选来源选择、证据映射、研究请求预算校验、安全抓取编排、证据条目规范化、失败与局限汇总，以及 `research_evidence_manifest` 生成能力。
- `research_gather_tool` 复用既有 `SearchProvider`、`web_fetch` 安全校验和 artifact storage，不复制 HTTP Provider、SSRF 防护或文件存储逻辑；Python 不直接写 Java/MySQL ledger，但可使用自身正式配置的 LLM 完成受控研究决策。
- 定义版本化的 `research_evidence_manifest.v1`：记录研究主题、实际查询、预算消耗、来源条目、抓取状态、受控摘录、选择理由、失败/冲突/不足说明和来源可追溯信息。
- 将证据清单作为真实、可回放的 artifact 返回；Java 继续通过既有 Python Tool Adapter、`DefaultToolRunner`、Artifact Runtime Registry 和 ledger 统一登记，而不是为该工具新建旁路账本。
- 在 Java 开发/测试工具配置和研究任务运行配置中注册该 Rich Tool，提供可供 ReAct 使用的参数 schema、工具说明及稳定 observation。
- 为 Runtime Event / Replay DTO 增加最小的版本化展示投影入口和内部阶段事实投影，使当前前端能展示研究摘要和 artifact 引用；本变更不实现专属来源浏览器、Python 内部实时阶段 SSE 或新的工作台页面。

## Capabilities

### New Capabilities

- `research-evidence-gathering`：在明确主题和受控预算下，收集、标准化并保存可追溯公开来源证据，向 ReAct、ledger、artifact 和运行展示输出职责分离的结果。

### Modified Capabilities

- `runtime-event-stream`：为带稳定 `presentation` 的研究证据收集结果提供安全、限长、可回放的展示投影，不下发原始 Provider 响应、完整抓取正文、密钥或本地存储路径。

## Non-goals

- 不实现 `research_report_tool`、Markdown/HTML/PPT 报告生成或报告引用写作；这是下一阶段的交付能力。
- 不实现无边界的 Python DeepSearch Agent：内部 LLM 只能在预定义的规划、来源选择、证据映射和有限充分性检查阶段输出 schema 校验后的结构化决策，不能自行访问网络、扩展预算、写 artifact 或直接生成最终研究报告。
- 不实现 Python 内部完整 LLM Ledger。prompt、原始响应、token、重试链和内部推理的持久化/调试回放属于已记录的后续优化方向；本阶段仅向 Java 返回不含敏感内容的阶段事实摘要。
- 不修改 ReAct 的多工具调度模型，不引入通用并发执行器；Rich Tool 内只在无共享副作用、顺序无关且有明确上限的抓取工作上评估受控并发。
- 不把任何网页全文、Provider 原始 JSON、搜索凭证、storageRef、本地路径或 artifact 正文默认送到 SSE/Replay/前端。
- 不实现专属前端研究工作台、来源筛选器、artifact 下载/预览、长期 RAG 或新的数据库表。

## Impact

- Python：新增正式 `ResearchLlmSettings` / LLM Client、受控内部 Research Agent、提示词与结构化响应校验、研究编排、证据模型、manifest 写入与单元/集成测试；复用第一阶段 provider、fetch security、observation 和 artifact storage。
- Java：增加 Python Tool 配置、工具适配/ledger 回归测试，以及 Runtime Event/Replay 的最小展示 projection DTO 映射。
- 前端：只消费后端投影的 `presentation.kind`，在现有工具卡/运行时间线中提供紧凑研究摘要的降级展示；专属来源列表 Renderer 后续单独变更。
- 运维：继续使用已有 `WEB_SEARCH_*` 环境变量，并新增与 Java 模型配置同源的 `RESEARCH_LLM_*` 部署配置；密钥只通过 Python 进程环境或密钥注入提供，绝不在 Java 到 Python 的工具请求、日志、ledger、SSE 或文档样例中传递。研究预算由 Tool 参数和服务端硬限制共同控制，不能只依赖模型提示词。
