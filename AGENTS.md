# Agent Collaboration Notes

本文件用于给新的 Codex 窗口提供项目级协作约定。执行具体功能前，请先阅读相关需求文档，尤其是当前版本交接文档：

- `docs/frontend-ledger-output-handoff.md`
- `docs/ledger-memory-artifact-upgrade-handoff.md`

## 通用约定

- 默认使用中文生成规格、计划、任务、说明和代码注释，除非现有文件或外部协议明确要求英文。
- 优先保持改动轻量、聚焦、高质量。不要为了显得完整而盲目新增对象、链路或抽象。
- 允许做必要的“减法”：如果已有 demo 级代码职责混乱、重复或阻碍正式化设计，可以在说明理由后清洗、合并或删除。
- 参考隔壁 `D:\JavaStudy\ai-agent-master` 的设计时，需要理解职责和流程后再融合到本项目，不能机械照搬。
- 工具层是 agent 能力的一部分，不是测试辅助层。Java 工具和 Python 工具都要按正式运行时能力开发。
- ReAct 决策依赖模型实际可见的 observation/context。工具返回不能只给“成功/失败”这类空泛文本，必须保留能支持下一步决策的关键信息。
- ledger、memory、artifact、observation/context 的职责必须清晰分离，避免把数据库记录、运行时产物和 LLM 可见上下文混在一起。

## 前端展示演进原则

- 前端与运行输出不应止步于通用日志式展示。长期目标是在不牺牲运行事实完整性、可回放性和安全边界的前提下，让用户清晰、自然地理解 Agent 的过程、结果和产物；展示层应随实际能力逐步达到丰富而不杂乱的产品体验。
- 后端的 ledger、runtime fact 和 artifact 仍是权威模型；面向前端的 Runtime Event / Replay DTO 是由后端拥有的展示投影协议，而不是为某一版 mock UI 反向定制的数据结构。前端只消费稳定 API / SSE，不直接读取数据库或 artifact storage。
- 需要专属展示时，优先由后端在展示投影层提供版本化、限长且安全的 `presentation.kind` / `presentation.data` 等契约，再由前端按内容形态渲染（如搜索列表、表格、图片、HTML、文件、JSON、Markdown）。仅当某个工具或产品能力具有稳定数据契约和明确产品价值时，才增加专属适配器；不要让前端到处依据工具名猜测动态结果 JSON，也不要为每个工具、skill 或模型预先制造专属 Renderer。

## 当前已完成背景

- skill 板块已升级为 master-style skill runtime。
- ledger / memory / artifact 正式化升级已完成，并已经过真实 ReAct 跨 Run artifact 闭环验证。
- 默认 skill 使用链路是 `skill_tool`、`skill_read_tool`、`skill_list_directory_tool`、`skill_glob_tool`、`skill_grep_tool`、`skill_script_runner_tool`。
- 旧的 `skill_execute_tool` 子空间执行链路暂时保留，但默认禁用，后续只作为架构优化备选。
- Java/Python 工具 observation 已做过一轮质量修复，后续改 ledger/memory/artifact 时不能破坏这条经验：LLM 能看到什么，比数据库完整保存什么更直接影响 agent 行为。

## 当前开发阶段

- 下一版本主题是“前端 + 运行输出 / 数据同步展示”，不是重新扩展 ledger 基础能力。
- 开始开发前必须阅读 `docs/frontend-ledger-output-handoff.md`，其中定义了现有运行时能力、前后端对接边界、首批功能范围和暂不实现项。
- 该阶段如需新增 API、SSE 事件或前端状态模型，应先审计已有 `AutoAgentExecuteResultEntity`、`ResponseBodyEmitter`、Execution Replay/Ledger Read 服务及其调用入口，再制定新 OpenSpec 变更；禁止前端直接读取数据库或本地 artifact storage。
- ledger 的远期演进（OSS、下载/预览、长期记忆/RAG 等）不属于本阶段，见 `docs/ledger-long-horizon-evolution.md` 与 `docs/ledger-artifact-follow-up.md`。
