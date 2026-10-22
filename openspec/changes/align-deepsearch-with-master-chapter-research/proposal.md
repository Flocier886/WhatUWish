## Why

本项目当前的 DeepSearch 已能并发执行多个搜索查询和来源抓取，但抓取后的原始正文仍集中交给一个最终 Writer。Writer 因此同时承担按研究维度筛选材料、提炼事实、处理重复和冲突、组织结构与生成报告，输入上下文和任务压力会随来源数量快速集中。新版 `ai-agent-master-02` 已通过“查询拆分为多个章节、章节并发研究、章节级摘要、最终章节合并”解决这一问题。本变更将该已验证的 master 实现直接搬运并适配到本项目的 DeepSearch 工具边界，让最终阶段主要处理章节整理结果，同时保持来源可追溯和现有 Rich Tool 交付闭环。

## What Changes

- 将 DeepSearch 的内部研究主链对齐新版 master：由查询结构规划生成多个研究章节及其搜索查询，每个章节独立维护研究状态。
- 按章节并发执行搜索、文档去重、章节级资料整理和摘要生成；章节内部支持 master 已有的多 query 并发搜索。
- 搬运新版 master 的章节状态、查询规划、章节摘要、可选轻量反思补搜和章节合并实现，以及对应完整 Prompt；只对本项目 Provider、抓取、配置和运行时协议做必要适配。
- 将最终报告阶段的输入从全部原始抓取正文调整为各章节的受控摘要、关键事实和来源引用关系；保留必要的来源正文/Artifact 事实供交付和后续读取。
- 保持 DeepSearch 作为 ReAct 可调用工具的定位，不新增通用子 Agent 平台，不改变主 Agent 的派发职责。
- 复用并保持现有 `DeepSearchEvent`、Artifact Storage、Runtime Event、Ledger、Live SSE、History Replay、Java Tool Adapter 和前端 presentation 合同；如需新增章节进度，只增加受控、版本化的 DeepSearch 展示投影。
- 允许清理本项目中因旧单主链而变得多余、职责混乱或重复的 DeepSearch 方法、对象和 Prompt，但必须以 master 对应实现或本项目现有安全/运行时合同为依据。
- 保留搜索、抓取、章节摘要、最终合并和 Artifact 失败降级的可测试边界；分支失败不能无条件清空其他已完成章节或已抓取来源。

## Capabilities

### New Capabilities

- `deepsearch-chapter-research`: 以 master-style 章节/研究维度为单位并发处理 DeepSearch 任务，并在章节级完成资料整理和摘要后形成最终报告。

### Modified Capabilities

- 无。仓库没有可供本变更直接修改的主 `openspec/specs/` DeepSearch capability；现有 DeepSearch 规格属于历史变更记录，不作为当前主规格复制或覆盖。

## Impact

- Python 重点影响 `ai-agent-station-study-tools-python/app/deepsearch/` 的 service、models、prompts、settings、LLM 调用和 presentation，以及 DeepSearch 定向测试。
- 优先搬运参考项目 `D:/JavaStudy/ai-agent-master-02/ai-agent-master/reactor-tool/reactor_tool/tool/deepsearch.py`、`tool/search_component/query_process.py`、`tool/search_component/chapter.py`、相关搜索组件和 `prompt/deepsearch.yaml`；不得只凭概念另写一套核心流程。
- 需要审计 Java DeepSearch Tool/Presentation Mapper、Runtime Fact、Replay、前端 DeepSearch renderer 和 Artifact registration，确认新章节过程是否需要受控投影适配；不改变通用 Rich Runtime 底座。
- 需要更新配置、错误和取消语义，使章节并发受本项目预算与取消边界约束，并防止原始正文、Prompt、内部 locator 或模型载荷进入公开 observation、SSE、Replay 或前端状态。
- 需要补充短小且有代表性的测试，验证章节分支确实先处理材料、最终 Writer 接收章节整理结果、来源仍可追溯、分支/Writer 失败能够受控降级，以及 Live/Replay/Artifact 合同不退化。
