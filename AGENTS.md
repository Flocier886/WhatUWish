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
