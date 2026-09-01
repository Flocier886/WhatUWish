## Context

上一阶段已完成图片 Rich Tool：Python 图片核心、Java `image_generation_tool`、输入/输出 Artifact、图片
`image/v1` Renderer、对象存储、Runtime Live/Replay 及图片工作台均已可用。其工作台入口却在
`WorkbenchImageGenerationExecutionService` 中创建 `AgentContext` 和 Runtime Run，再直接调用
`ImageGenerationTool.executeRich(...)`；前端以 Runtime Console、`loadReplay`、`RuntimeOperationList` 和
`ArtifactReferenceList` 组织历史与结果。

这对 Agent Tool 是正确的，但对工作台产品不合适。隔壁 master 的 `ImageGenerationTool` 和
`WorkspaceImageGenerationServiceImpl` 共用图片执行 Kernel，工作台通过直接接口返回结果，以本地消息状态展示，
并按 `requestSource=workspace` 查询独立分页历史。本项目需要借鉴该分离方式，同时保留更严格的 Artifact
存储和受控内容访问约定，不能照搬其 Data URL、持久 URL 或浏览器直连对象存储的模型。

当前本地数据库已部署 `image_generation_execution` 与有序输入 Artifact 关联表；其中
`tool_invocation_id NOT NULL + UNIQUE + FK` 将表错误地锁定为 Runtime Tool 的附属投影。本阶段将其调整为
图片生成业务执行的共享投影，而不是另建一套工作台表或版本树。

## Goals / Non-Goals

**Goals:**

- 让 Agent Runtime 与图片工作台共享 Python 图片核心、Java/Python 协议、请求规范化、Artifact Storage、
  输入校验、输出登记和图片预览下载能力。
- 让图片工作台直接执行图片生成，不创建 Agent Run、不伪造 Tool Invocation、不调用
  `image_generation_tool.executeRich(...)`。
- 保持 Runtime 图片 Tool 的 Rich Runtime、Tool Invocation、Runtime Event、Live、Replay、LLM observation
  行为不变。
- 使用 `image_generation_execution` 的来源标识和工作台专属 DTO/API 支撑独立的分页创作历史。
- 让工作台前端以本地创作消息、生成状态、图片画廊和历史批次为主，而非 Runtime 的日志式过程组件。
- 延续 Artifact 的受控内容访问、对象存储兼容、物理可用性检查和不泄露 locator/URL/Base64 的边界。

**Non-Goals:**

- 不实现图片版本树、父子图片链、跨会话素材库、草稿、多轮图片上下文记忆或完整创作项目模型。
- 不实现图片理解、多模态决策 Agent、普通聊天附件、图像 RAG 或把图片字节自动注入 ReAct Context。
- 不新增工作台专属 Ledger/Event 表，也不将每个生成阶段复制为 Runtime Event。
- 不改变 Python 图片生成核心的模型调用、Responses/edits/fallback 分支和已验证能力矩阵。
- 不向浏览器暴露模型密钥、模型服务地址、对象存储 locator、上游 URL、Base64 或原始模型响应。

## Decisions

### 1. `image_generation_execution` 是共享业务执行投影，来源而非表名区分入口

新增受限来源字段：`AGENT_RUNTIME`、`WORKBENCH`。每行只代表一次正式图片生成业务执行，而不再天然等于
一次工具调用。

- `AGENT_RUNTIME` 行必须保留非空 `tool_invocation_id`，并继续受现有唯一索引和外键约束保护；
- `WORKBENCH` 行的 `tool_invocation_id` 必须为 `NULL`，不创建 synthetic Tool Invocation；
- `run_id` 对 Runtime 仍关联 Agent Run；工作台不创建 Runtime Run，其 `execution_id` 同时作为工作台
  Artifact 的受控访问 scope；
- `session_id`、`request_id`、模式、数量、状态和受控终态摘要对两种来源均有效；
- 工作台历史按 `execution_source + session_id + started_at` 分页，绝不通过 `run_ledger` 或 `agentId` 推断。

保留现有有序 input Artifact 关联表。参考图、遮罩图的角色和顺序属于图片生成执行自身，与入口无关；输出图片
继续只由 `artifact_ledger` 和 Storage 作为文件权威，不在 execution 表复制 URL、locator 或二进制。

**替代方案：**新增 `image_workspace_generation` 和独立关系表。拒绝，因为当前 execution 与 input 关联已经精确
描述工作台所需的稳定业务事实；额外表只会复制状态与 Artifact 关系，增加迁移和维护成本。

### 2. 复用共享图片执行内核，保留两种入口适配器

按 master 的 `ImageGenerationExecutionKernel` 思路，将目前散落在 `ImageGenerationTool` 中的通用部分收口为
最小共享执行内核：受控 start request、Java/Python stream client、上游阶段/终态协议校验、图片结果一致性、
超时和兼容错误收口。Python `image_generation` 核心保持不动。

Agent Runtime 适配器仍负责：当前 Run 图片输入授权、Tool Invocation 生命周期、Runtime Fact、Runtime Event、
Replay 与 LLM observation。工作台适配器负责：上传输入、创建 `WORKBENCH` execution、工作台输出 Artifact
登记、最终工作台结果 DTO。两者不得互相调用。

**替代方案：**让工作台直接调用 Python，或复制 `ImageGenerationTool` 后删减 Tool 部分。前者绕开统一协议与
Artifact 边界；后者会使模型执行、终态校验和错误处理再次分叉。

### 3. 工作台采用直接长请求和本地创作状态，不复用 Runtime Live/Replay

工作台 API 使用直接的 multipart 长请求：后端在请求内完成上传、图片执行、输出 Artifact 登记后返回受控的
`WorkspaceImageGenerationResult`。请求预算沿用图片生成长任务配置，前端提交后立即插入本地用户消息和生成中
占位，收到结果后更新为图片结果卡；失败仅更新该次消息的受控错误。

工作台不订阅 Runtime SSE、不消费 `TOOL_STARTED/TOOL_PROGRESS/TOOL_RESULT`、不调用 Runtime Replay。它通过
独立 history API 分页恢复已完成工作台 execution 及结果 Artifact。这个“即时 loading + 最终结果 + 历史恢复”
模型与 master 对齐，且不需要为当前目标创建工作台专属事件账本。

**替代方案：**沿用当前 `ResponseBodyEmitter` 和 Runtime Session Registry。拒绝，因为即使事件名改写，工作台
仍会被 Run Timeline、Tool Association 和 Runtime 前端 reducer 绑定，无法达成产品边界分离。

### 4. 工作台 Artifact 继续使用统一存储和受控内容 API

工作台上传的参考图/遮罩图和生成结果都登记为正式 Artifact。`ArtifactLedgerEntity.runId` 在工作台记录中写入
`imageGenerationExecutionId` 作为文件访问 scope；此值不是 `run_ledger` 的 Agent Run，也不参与 Runtime Replay。
Artifact 内容服务继续根据 `scopeId + artifactId` 查找、鉴权和物理 inspect。为避免工作台前端语义混淆，新增
图片工作台 Artifact 内容路由或对应 DTO 字段，将该 scope 明确表述为 `executionId`，但内部复用同一
ArtifactContentAccessService，不复制 Storage 读取、preview/download 或软删除降级逻辑。

**替代方案：**返回 master 风格 `previewUrl/downloadUrl/ossUrl`。拒绝，因为会将对象存储和上游 URL 变成浏览器
持久状态，破坏当前 Artifact 权威、受控访问与删除降级模型。

### 5. 工作台前端保留编辑能力，替换数据模型和主展示组件

保留现有已迁入的参考图队列、尺寸检测、Canvas 遮罩绘制/擦除/清空及上传文件交互。替换以下 Runtime 依赖：

```text
useRuntimeConsole / startImageGenerationRun / loadReplay
RuntimeOperationList / ArtifactReferenceList
按 agentId 过滤 Run 的历史
```

改为工作台 API data source、`WorkspaceGeneration` DTO、直接请求状态、分页 history hook 和图片画廊。结果图
通过 `executionId + artifactId` 请求受控 preview/download；Blob/Object URL 生命周期继续由通用图片 Renderer 或
相同的 Artifact content gateway 管理。历史只在用户主动加载更多时向后分页，不能一次取回整个会话。

### 6. 数据库使用兼容 ALTER 迁移，不重建已部署图片表

新增 SQL 迁移在现有表上完成：增加 `execution_source`，放宽 `tool_invocation_id` 非空约束，保留其 FK 与唯一
索引，给历史行回填 `AGENT_RUNTIME`，并增加工作台按来源/会话/时间读取的索引。迁移前后 Runtime 的既有行均
保持可读；input 关联表不迁移数据、不重建约束。SQL 必须带中文表/字段/索引注释，并明确适用于已部署表的
升级，而不是仅提供 `CREATE TABLE IF NOT EXISTS`。

## Risks / Trade-offs

- **[直接长请求可能受代理或浏览器连接时限影响]** → 使用已验证的长任务 timeout；后端先写 execution 状态和
  Artifact，失败后仍可从工作台历史查看已完成结果；不为解决该风险提前引入新事件系统。
- **[工作台与 Runtime 共享内核时误引入 Tool 依赖]** → 以内核接口为唯一共享点；测试断言工作台路径不创建
  Tool Invocation、Runtime Event 或 RunLedger。
- **[`ArtifactLedger.runId` 名称可能误导工作台语义]** → 仅作为既有内容服务的 scope 实现字段；工作台公开 DTO/
  API 使用 `executionId`，并在代码注释与文档中明确它不代表 Agent Run。
- **[模型生成成功但 Artifact 登记失败]** → 将 execution 标为失败或受控不完整，禁止向前端声明可交付图片；已落盘
  的无账本对象不进入结果/历史。
- **[Runtime 与工作台历史混读]** → Repository/API 强制来源过滤；测试覆盖相同 session 中两类执行相互隔离。
- **[直接复制 master URL 模型破坏安全边界]** → 保留 master 交互组织与 Kernel 分离思想，只适配其文件输出到本项目
  Artifact；不迁入 URL/浏览器配置逻辑。

## Migration Plan

1. 先执行本阶段新的 MySQL ALTER 迁移，确认已有图片 Tool execution 均被标记为 `AGENT_RUNTIME`，原
   `tool_invocation_id` 外键和唯一关系未受影响。
2. 实现共享图片执行内核和工作台直接执行入口；先以单元/集成测试证明工作台执行不产生 Tool Invocation、
   Runtime Event 或 Agent Run，再保留 Runtime Rich Tool 回归。
3. 切换工作台前端到新 API 与 history DTO，删除工作台对 Runtime Console/Replay 的主路径调用。
4. 以真实模型依次验收文生图、单参考图编辑、遮罩编辑、图片预览/下载、工作台历史分页及 Runtime 生图回归。
5. 回滚时部署上一版本应用即可继续读取旧 execution 行；新增来源字段、索引、工作台 execution 和 Artifact
   保留，不删除已提交的文件或账本事实。

## Open Questions

- 无阻塞问题。工作台第一版固定为直接长请求，不实现工作台 SSE；如果未来真实部署证明连接时限不足，再以独立
  OpenSpec 设计可恢复的工作台事件通道。
- 同一请求的 `n > 1` 能力仍由 provider 实际矩阵决定。本阶段不通过拆分请求伪造多输出成功，工作台应展示
  当前受控结果或失败。
