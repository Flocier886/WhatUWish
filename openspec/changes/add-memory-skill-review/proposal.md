## Why

工作记忆逐条持久化、压缩和旧会话查询已经接入，但任务中形成的可复用方法还不能自动补充到现有 Skill 库。作为记忆升级第四阶段，本变更以完整新版 `D:/JavaStudy/ai-agent-master-02/ai-agent-master` 的成功轮次后台复盘为直接参考，优先移植已有流程、提示词和文件操作实现，补齐从任务经验到后续 Skill 使用的闭环。

## What Changes

- 主 ReAct 成功收尾后按会话成功轮数调度后台复盘，沿用 master 的可配置间隔、同会话防重入、有界线程池、步数和超时限制。
- 复用现有 ReAct 决策与工具循环，以明确的单次运行模式隔离主会话工作记忆、压缩、Ledger 和用户输出；复盘自己的消息不回写主会话，也不递归调度。模式职责集中，不复制另一套 ReAct 或引入通用子 Agent 平台。
- 沿用 master 的 Skill 复盘提示词：优先补充已使用及同类 Skill，必要时创建类别级 Skill，支持辅助文件；没有可复用经验时正常结束。
- 复用现有 Skill 发现和读取能力，借用 master `workspace_write/edit` 的核心实现增加限定 Skill 库的写入、局部编辑和必要的读取状态适配，不迁移 PlanMode、通用 Workspace 和文件交付链。
- 文件写入成功后返回有信息量的 observation；复盘结束时刷新并核验注册表，使后续主 Run 能发现有效变更。
- 参考 master 的 fork 执行记录，增加轻量独立复盘执行表，记录来源、状态、实际变更路径和注册结果；Skill 正文仍存文件，不使用偏好表或 Artifact 存储。
- 补齐中文注释、定向隔离验证及阶段交接；已按用户新授权补齐真实模型新建、更新、无变更和后续主任务使用证据。

## Capabilities

### New Capabilities

- `memory-skill-review`：成功轮次触发、独立 ReAct 复盘、Skill 文件沉淀、注册刷新及独立执行记录。

### Modified Capabilities

无。本仓库 `openspec/specs/` 当前无已归并的正式能力规格；现有工作记忆、Ledger、Artifact 与 Skill 使用合同作为兼容约束，写入新能力的场景。

## Impact

- 领域层：ReAct 成功收尾、`AgentContext` 单次运行模式、ReAct 生命周期边界、ToolRunner、LLM 调用记录边界、Skill 文件工具和注册中心。
- 基础设施及应用层：后台服务、有界执行器、配置、复盘记录 Repository/MyBatis 与建表/增量 SQL。
- 默认参考参数为每会话成功 5 轮触发、最多 6 步、90 秒超时；单用户共用现有 Skill 库，不要求 userId、owner 或 `CuratedMemoryStore`。
- 不新增前端 API、SSE 协议或 Renderer；不调整 SummaryAgent、主任务并发工具策略、工作记忆逐条持久化或压缩算法。
- 稳定偏好/事实记忆、压缩前 flush、RAG、Plan-Execute、通用 Workspace/子 Agent 平台不在本阶段范围。
- 用户已授权 `/opsx:apply` 并追加简短真实测试授权，代码、定向离线测试、真实建表及模型/文件闭环已完成。用户已在审核和来源核对后批准提交当前分支；本次只做本地提交，推送、合并和归档等待另行指令。当前事实以 `docs/memory-skill-review-handoff.md` 为准。
