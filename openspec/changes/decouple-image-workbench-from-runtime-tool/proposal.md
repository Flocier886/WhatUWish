## Why

当前图片工作台虽然已经具备文生图、参考图、遮罩、Artifact 和图片预览下载能力，但其后端直接调用
`image_generation_tool`，前端也以 Agent Run、Runtime Event 与 Replay 作为主数据源。结果是工作台被固定的
Runtime Tool 调用链限制，历史和页面体验都更像一次 Agent 工具执行，而不是可直接使用的图片创作工作台。

隔壁 master 已证明可以在不重复实现图片生成核心的前提下，让 Agent Runtime 与图片工作台共享图片执行能力，
但使用各自的入口、历史查询和展示状态。本阶段在既有图片 Rich Tool 已完成验证的基础上完成该职责收口。

## What Changes

- 将 `image_generation_execution` 从“一次 Tool Invocation 的专属投影”调整为图片生成能力的共享业务执行投影，
  通过稳定执行来源区分 `AGENT_RUNTIME` 与 `WORKBENCH`；Runtime 保留与 Tool Invocation 的一对一关联，
  工作台不再伪造 Tool Invocation 或 Agent Run。
- 将图片工作台后端改为直接调用 Agent Tool 与工作台共用的图片执行内核；继续复用 Python 图片生成核心、
  Artifact Storage、输入校验、参考图/遮罩顺序关系、输出 Artifact 与错误处理，但不经过
  `image_generation_tool.executeRich(...)`。
- 为图片工作台提供专属的提交状态与分页历史读取合同，按工作台来源和会话恢复创作批次；不再以 Runtime Replay
  或按 `agentId` 过滤 Run 作为工作台历史的主数据源。
- 将图片工作台前端改为创作消息、生成状态、结果画廊和工作台历史视图，保留现有参考图队列、Canvas 遮罩、
  图片受控预览与下载；不再以通用 Runtime 操作列表和文件卡列表作为主体验。
- 保持 Agent Runtime 的图片 Rich Tool、Tool Invocation、Runtime Event、Live、History Replay 和 LLM
  observation 的现有语义与入口兼容，避免工作台改造影响 Agent 调用能力。

## Capabilities

### New Capabilities

- `image-generation-execution-origins`: 定义图片生成共享执行投影、来源归属、输入/输出 Artifact 关系及 Runtime 与工作台的兼容边界。
- `image-generation-workspace`: 定义直接图片工作台的执行接口、轻量状态、分页历史、受控文件交付与前端创作体验。

### Modified Capabilities

- 无。

## Impact

- Java：图片执行持久化实体/Repository/MyBatis 映射、SQL 迁移、工作台 application service 与 HTTP API；抽取或复用图片执行内核，保留 Rich Tool Runtime 适配器。
- Artifact：工作台输入/输出 Artifact 继续经现有 Storage 与内容 API 管理，但其归属标识将由工作台执行记录承载，不要求创建 Agent Run。
- 前端：移除工作台对 Runtime Console、Runtime Replay、`RuntimeOperationList` 与通用 Artifact 文件卡的主路径依赖；新增工作台 API 数据源、分页历史状态和图片结果画廊数据模型。
- Python：继续复用已迁入的 `image_generation` 核心与现有协议，不重新实现图片模型调用或引入浏览器直连模型/对象存储。
- 数据库：为本地已部署的图片执行表提供兼容迁移 SQL；不新增图片版本树、工作台 session/turn 多表或重复文件存储表。
