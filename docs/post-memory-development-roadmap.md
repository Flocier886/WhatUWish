# 记忆优化完成后的开发方向与新窗口交接

记录时间：2026-10-21。本文保存用户确定的后续优先级、参考原则和继续入口，供新 Codex 窗口恢复上下文。本文不是新的功能实现规格；本次只记录方向，不开展业务开发、提交或分支操作。

## 1. 当前状态与优先级

用户确认本轮 memory 优化阶段已经完成，并已自行处理分支。记录时当前分支为 `master`，包含提交 `b04f697`（`feat(memory): 接入 master-style 后台复盘与 Skill 经验沉淀`）。这一信息只是记录时的状态，新窗口必须重新检查工作树，不自动切换、合并或建立分支。

后续主线按用户最新说明确定为：

1. **先优化 DeepSearch 并发分支的信息处理，减轻最终 writer 的上下文与任务压力。**
2. **随后重点移植新版 master 的新增工具，快速扩大本项目实际能力。**
3. ReAct 终答与收尾、主 Agent 的子 Agent 派发等事项保留为独立候选，不自动排在上述两项之前，也不作为所有新工具接入的共同前置。

用户的长期目标是尽快向新版 master 的功能靠齐，在理解和掌握现有能力后更自主地扩展，并有机会与原作者共同讨论、研发新功能。不要把该目标改写为优先补全 Plan-Execute 或重建复杂工作流。

## 2. 第一优先：DeepSearch 分支处理与 writer 减负

### 用户提出的问题和预期

DeepSearch 是宽泛的搜索工具。用户指出，当前并发搜集的信息最终集中交给 writer，导致 writer 同时承担大量材料阅读、筛选、整合与写作，上下文压力和任务压力过大。预期是在并发处理阶段，让各分支小 Agent 分担信息处理，再由 writer 汇总，避免最终单点承受全部原始材料。

用户明确说明新版 master 已针对这一问题优化，要求作为重要代码参考。**本次文档整理尚未逐段核对其最新实现**，因此分支究竟按查询、子问题还是其他维度组织，如何保留来源、如何组织交给 writer 的内容，均须在下一阶段阅读真实源码后确定，不能把本文概述当成已经证实的实现细节。

### 实施原则

- 聚焦这个压力分配问题，保持流程直白；不要恢复此前已删除的 Planner/Ground/Coverage/Gap 等复杂节点，也不要为了分支小 Agent 自动引入通用子 Agent 平台。
- 优先理解并搬用完整新版 master 的分支执行、结果整理及 prompt；只对本项目工具、模型配置、数据对象和运行时合同做必要适配，不能只看宏观思路后另写一套。
- 搬用 prompt 时优先保留完整原文和关键规则；修改依赖项目内部能力的部分时说明原因。代码和文档注释仍默认中文。
- 验收要检查 writer 实际收到什么、分支是否确实承担信息处理、来源是否仍可追溯，以及最终回答质量。不能仅靠少传材料、截断文本或限制输出长度宣称已解决问题。
- 具体预算、并发数、分支输出结构和降级方式待对照源码后规划，不在意向文档中预先创造框架。真实测试保持短小、有代表性，避免不必要的模型和 token 消耗。
- 维持既有来源材料/Artifact、Rich Progress、Ledger、Live/Replay 及 DeepSearch 与 Report 的职责边界，避免以内部优化破坏已有正式工具接入。

### 新窗口阅读入口

先读本文件和 `AGENTS.md`，再查看：

- `docs/deepsearch-simplification-handoff.md`：现有简化主链、已搬用 prompt、预算及历史验证边界。
- `docs/deepsearch-rich-python-stage-handoff.md`：早期设计与不可退化约束；其旧阶段表不能覆盖后续 release handoff。
- `docs/rich-tool-runtime-release-handoff.md`、`docs/rich-tool-runtime-extension-release-handoff.md`：正式 Rich Runtime 和共用登记、回放入口。
- `docs/report-rich-tool-release-handoff.md`、`docs/report-session-artifact-input-handoff.md`：DeepSearch 与 Report 的已有衔接。
- 本项目 `ai-agent-station-study-tools-python/app/deepsearch/`，重点 `service.py`、`execution.py`、`models.py`、`prompts.py`、`settings.py`，以及 `app/tests/test_deep_search.py`、`test_deep_search_sse.py`。
- 完整新版参考 `D:/JavaStudy/ai-agent-master-02/ai-agent-master/reactor-tool/reactor_tool/tool/deepsearch.py` 和 `prompt/deepsearch.yaml`，并沿其调用链查找分支实现；不要只比较最终 answer prompt。

下一步先探索 master 与本项目的真实差异，再商讨并创建只针对这一阶段的 OpenSpec；用户下达 apply 后再实施。

## 3. 第二优先：移植新版 master 的新工具

DeepSearch 这一点优化后，进入更重要的工具能力拓展阶段。优先对象是新版 master 新增且本项目尚未具备的工具，以及已有工具的重要功能差异；不是优先补全 Plan-Execute 等工作流。

开发方式应体现有现成参考代码的优势：

- 先盘点新版 master 的实际工具清单与本项目已有能力，区分已具备、可直接适配、需要少量配套和依赖较多的工具，避免把已经完成的 Report、图片生成、MCP、Skill、RAG 等重新作为全新任务开发。
- 每个候选记录具体源码、prompt、依赖、配置和主要效果，按用户价值与适配成本商讨接入顺序。当前没有指定一份已经批准的工具清单，不虚构 master 已有工具或承诺全部接入。
- 能搬用的核心代码、参数和完整提示词尽量搬用，保留来源；只对本项目必要边界做适配。快速指减少重复构思和平台重建，不能以速度为由省略运行时对接或降低主要功能效果。
- 工具能力通常可以接入现有 ReAct，不以实现 Plan-Execute 为前提。若某个工具确有额外工作流或工作区依赖，应单独说明并评估，而不是整体搬入所有配套。
- 普通工具复用现有 ToolRunner 和有决策价值的 observation；需要 Rich 能力时复用现有 Rich Progress、Artifact、事件和 Replay 合同，不为每个工具重新建一套底座。
- 每个重要阶段单独规划、实施、验证和交接；提交消息写清参考来源、实际功能、验证及边界，提交和推送等待对应用户指令。

## 4. 保留的独立候选与暂缓内容

| 事项 | 已讨论的问题或方向 | 当前定位 |
| --- | --- | --- |
| ReAct 终答及收尾 | ReAct 与 SummaryAgent 高度重复；参考 master 直接取 ReAct 终答，并将交付、Artifact 选择和 Ledger 收尾落实到明确职责 | 后续单独讨论；不能直接删除 SummaryAgent，不能挤占上述优先级 |
| 主 Agent 派发子 Agent | master 以工具形式派发独立执行；评估上下文、工具权限、取消、结果回传及 Ledger/Artifact 关系 | 独立候选；不要与 DeepSearch 内部分支处理自动混为同一改造 |
| 稳定偏好/事实记忆 | 用户身份和归属边界尚未接入；无登录不代表系统只允许一个会话或一个实际使用者 | 继续暂缓，按需独立立项 |
| 旧记忆 RAG 增强 | 当前已实现 master 式数据库关键词查询；语义召回可作为未来增强 | 不替换当前已完成方案，不是下一阶段必做 |
| 事件时序与运行韧性 | 跨系统事件时序、运行中断、后台复盘跨重启恢复等 | 保留已有交接和 `docs/runtime-interruption-and-resilience-future-notes.md`，不混入工具迁移 |

ReAct 收尾和子 Agent 的已有背景见 `docs/memory-upgrade-roadmap.md` 的“后续 ReAct 主流程收口”。新增工具的依赖评估若发现确实需要其中某项，应向用户说明实际代码证据后再调整顺序，不能提前默认重构。

## 5. 参考项目与协作约定

- 自研项目是当前 `D:/JavaStudy/ai-agent-station-study`；参考项目是开源 master，两者角色不同。
- 完整新版本固定以 `D:/JavaStudy/ai-agent-master-02/ai-agent-master` 为准。同级旧 `ai-agent-master` 曾因解压混入新旧内容，不作为新版权威来源；用户更新参考目录后再核对最新路径和版本。
- 用户明确允许并鼓励搬用适合的开源代码和 prompt，目的是提高开发速度、保持效果并拥有具体源码参照。不能将其误解为只许借鉴思想、必须从零重写。
- 理解职责后做必要适配；保持轻量、可读、解耦，避免新增与当前目标无关的平台、抽象和流程。
- 本文记录的是后续方向。新窗口先恢复上下文并进行下一阶段分析，不因本文自动启动全部开发、修改分支或提交推送。

## 6. 本次交接状态

- **已经确认的事实**：用户确认 memory 阶段完成并已处理分支；本次已记录新的优先级、参考原则和继续入口。memory 验证详情以各独立阶段交接为准。
- **本次应完成但尚未完成的事项**：无；本次范围是记录方向。后续 DeepSearch 源码对照、规格、实现和工具盘点属于下一阶段，均尚未因本文而完成。
- **阶段外事项**：第 4 节候选保留，不纳入本次文档整理的实施范围；历史交接中的具体未验证边界不得被本文抹去。
- **已修正的讨论偏差**：助手此前将 ReAct 收尾推测为最自然的下一阶段，现以用户明确的“先 DeepSearch、再新工具拓展”顺序为准，不再将该推测当成已确定计划。
