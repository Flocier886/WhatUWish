# 图片生成 Rich Tool 与工作台解耦阶段交接

> **当前状态：`decouple-image-workbench-from-runtime-tool` 已完成实现、定向回归、公开边界审计和最小真实服务验收，等待用户代码/视觉审核与提交批准。**
>
> 本文记录已验证事实和明确未验证边界，不代表已经获得用户的提交、推送、归档或下一阶段开发授权。在用户明确批准前不得自动提交、推送、归档、清理工作树或启动 Maven 下载依赖。

## 0. 2026-08-31 工作台解耦增量（当前权威）

本次 OpenSpec 变更为 `decouple-image-workbench-from-runtime-tool`。本文后续所有将“图片工作台”描述为
Runtime Run / Runtime SSE / Runtime Replay 主路径的文字，均是上一个图片 Rich Tool 阶段的历史基线，不再代表
当前代码。

当前两个入口的职责边界为：

```text
Agent Runtime
  -> image_generation_tool（Runtime Adapter）
  -> Tool Invocation / Runtime Fact / Live / Replay / LLM observation
  -> 共享 ImageGenerationExecutionKernel
  -> Python 图片核心 / Artifact Storage

图片工作台
  -> 直接 multipart 长请求 + 本地创作状态 / 独立分页 history
  -> WORKBENCH image_generation_execution + executionId Artifact scope
  -> 共享 ImageGenerationExecutionKernel
  -> Python 图片核心 / Artifact Storage
```

### 0.1 已验证的完成事实

- `image_generation_execution` 已扩展为共享图片业务执行投影：`execution_source` 区分
  `AGENT_RUNTIME` 与 `WORKBENCH`；工作台 execution 的 `tool_invocation_id` 为 `NULL`，不创建 synthetic
  Tool Invocation 或 Agent Run。兼容 ALTER 脚本为
  `docs/sql/image-generation-workbench-decoupling.sql`，包含旧 Runtime 行回填、非空约束放宽及稳定分页索引。
- `ImageGenerationExecutionKernel` / `DefaultImageGenerationExecutionKernel` 收口 Java/Python 图片流协议、
  请求规范化、顺序和终态校验、图片输出一致性与错误处理。`ImageGenerationTool` 仅作为 Runtime Adapter；
  `WorkbenchImageGenerationExecutionService` 仅作为工作台 Adapter，两者不互相调用。
- 工作台执行会登记有序 reference / mask input Artifact、创建 `WORKBENCH` execution、调用共享内核、
  登记 output Artifact 并以 `executionId` 作为 Artifact 内容访问 scope。它不会写入 Tool Invocation、
  Runtime Event、Runtime Replay 或 Run Ledger；Artifact Ledger 只用于权威文件事实。
- 工作台 API 已改为：`POST /generations`、`GET /history` 以及以
  `executionId + artifactId` 表达 scope 的 metadata / preview / download。公开 DTO 不返回 Runtime `runId`、
  storage key/ref、对象 key、上游 URL、Base64、原始模型响应、模型配置或凭证。
- 前端工作台不再使用 `RuntimeDataSource.startImageGenerationRun`、`useRuntimeConsole`、`loadReplay`、
  `RuntimeOperationList`、`ArtifactReferenceList` 或按 `agentId` 筛选 Run。它以本地“请求 / generating /
  成功画廊 / 受控失败”状态和工作台来源 history 展示创作批次；历史下一页只增量追加。
- 图片预览和下载仍只经过受控 Artifact API。预览、切换与卸载均释放临时 Blob/Object URL；React 状态不保存
  图片 Base64、持久对象 URL、模型响应或模型配置。
- 已在本地开发库完成兼容迁移：新增并回填 `execution_source`、将 `tool_invocation_id` 放宽为可空、建立
  `idx_image_generation_execution_source_session_time` 分页索引，并核验表/关键字段中文注释正常。

### 0.2 本次定向验证证据

- Python：现有 `.venv` 执行 `pytest app/tests/test_image_generation.py -q`，结果 `12 passed`。
- Java：`ImageGenerationWorkbenchControllerTest`（4）、`WorkbenchImageGenerationExecutionServiceTest`（4）、
  `ImageGenerationRichToolSupportTest`（5）、`ImageGenerationExecutionRepositoryTest`（3）的 surefire 报告均为
  `Failures: 0, Errors: 0`。本次复跑始终使用 Maven `-o`，未下载依赖；完整 reactor 在终端输出窗口结束前未
  返回最终退出码，因此不把这次重跑额外表述为新的完整 Maven 成功证据。
- 前端：图片工作台组件和数据源定向测试 `8 passed`，`npm run build` 通过。唯一构建提示是既有 Vite 主 chunk
  超过 500 kB 的建议，未在本变更引入无关分包改动。
- 安全审计：工作台前端目录未引用 Runtime Console / Replay / 通用 Runtime 展示组件；数据源只调用
  `/generations`、`/history` 和 `executionId + artifactId` 的受控内容路由。敏感字段仅出现在服务端 Artifact
  写入和 Python 私有协议边界，前端将其列为递归拒绝字段。
- 真实服务：完整 Java 应用以开发 profile 启动于本机 `8091`，既有 Python 图片服务在 `18081` 可用；本次只做了
  一次 Maven 离线 reactor package，不执行 `mvn install` 或任何联网依赖下载。
- 工作台文生图：`COMPLETED`，生成 1 个 `image/png` Artifact；同一 execution scope 的 preview 与 download
  均为 `image/png` 且字节数一致。history 首页返回该批次，第二页为空，分页和时间排序正常。
- 工作台单参考图编辑：`COMPLETED`，登记 1 个 reference input Artifact 和 1 个 output Artifact。
- 工作台遮罩编辑：`COMPLETED`，登记 1 个 reference、1 个有序 mask input Artifact 与 1 个 output Artifact。
- Agent Runtime 文生图：ReAct 运行完成，Live SSE 包含 `TOOL_STARTED`、`TOOL_PROGRESS`、`TOOL_RESULT`、
  `ARTIFACT_CREATED` 与 `RUN_COMPLETED`；同一 Run 的 History Replay 为 `COMPLETED`、`historical=true`，并保留
  Tool/Artifact 事实。用该 Runtime session 查询工作台 history 返回 0 条，证明两类入口按来源隔离。

### 0.3 本阶段尚未完成项及完成条件

- 用户尚未完成本次代码审核、视觉验收与提交批准。完成条件：用户明确确认后，再按指令决定提交、推送和 OpenSpec
  归档；当前不得自动进行这些动作。

### 0.4 发现但不属于本阶段的问题

- 原有图片 Rich Tool 的 provider 能力矩阵仍以本文第 3.4 节为准；本次没有改写 Python 图片核心，也没有将
  多参考图编辑、chat 多模态 fallback 或同请求多输出伪造为已经真实成功。
- 直接 multipart 长请求依赖部署侧的连接/代理时限。本阶段不为此引入工作台 SSE；若真实部署出现时限问题，
  应以独立 OpenSpec 设计可恢复的工作台过程通道。
- 当前项目仍是本地单用户信任边界，用户/租户级文件授权、删除 UI、素材库、版本树、多轮创作记忆和普通聊天附件
  不属于本阶段。

### 0.5 已修复且不应重复挂账的中间故障

- 前端新增编辑/下载测试最初受到 JSDOM 默认 Canvas 与浏览器导航模拟限制；已通过测试专用 Canvas / anchor
  stub 覆盖，未向生产代码加入测试兼容分支。
- 代码审核中发现工作台组件被压缩为超长行；已恢复为当前可读实现并重新通过前端测试和生产构建。
- 兼容迁移末尾曾批量修改所有字段字符集，导致被 input Artifact 表外键引用的主键列与引用列排序规则不兼容。
  核心迁移已成功落库；脚本现改为只重写表注释和保持原排序规则的主键注释，避免后续同类迁移失败。

## 1. 本阶段目的与边界

本阶段将隔壁 `D:\JavaStudy\ai-agent-master` 已有图片生成核心迁入本项目，并只在边缘进行必要适配：

```text
Agent / 图片工作台
  -> Java Image Rich Tool / 统一正式 Run
  -> Python Image Generation Service
  -> 上游图片模型（Responses / native edits / compatible fallback）
  -> Artifact Storage
  -> Artifact Ledger + Image 专属 execution 投影 + Runtime Event Ledger
  -> Live SSE / History Replay / image/v1 Reader / download
```

迁入范围包含文生图、单参考图编辑、遮罩编辑、多参考图兼容分支、请求与响应兼容降级、图片二进制物化、MIME/
扩展名推断、去重、文件命名和上游大图片响应脱敏。Java/Python 的改动仅负责服务端配置、输入 Artifact 授权
读取、输出 Artifact 正式登记、Rich SSE 适配与本项目工作台接入；不在浏览器中保存模型密钥、模型 endpoint、
上游临时 URL、Base64、storage locator 或原始模型响应。

图片工作台不是直连模型的独立页面。每次提交都会创建正式 Run，上传的参考图和遮罩首先成为受控 input
Artifact，然后经同一个 Image Rich Tool 生成有序 output Artifact。历史、文件卡、Reader 和下载均复用
Runtime Event、Artifact API 与 Replay。

## 2. 数据库部署前提

- `docs/sql/image-generation-rich-tool.sql` 已在本地开发数据库执行。
- 已确认 `image_generation_execution` 与 `image_generation_execution_input_artifact` 两张表、索引、状态字段及
  reference/mask 有序输入关联可用；表和字段均有中文注释。
- 专属 execution 投影只保存模式、尺寸、输入输出数量、回退标记、状态、受控摘要、错误和时间等业务身份。
  图片正文、上游 URL、Base64 和存储 locator 继续只由 Artifact Storage/Artifact Ledger 的受控内部链路持有。

## 3. 已验证的完成事实

### 3.1 代码、协议与运行时合同

- Python `image_generation` 模块已保留 master 图片生成核心的主要请求分支：Responses 主路径、兼容
  image-generation fallback、chat fallback、native `/images/edits` 单图/遮罩 multipart，以及多参考图的
  多模态输入构造。核心逻辑未以轻量自实现替换。
- Java 为图片工具建立独立输入授权、执行投影、稳定事件 DTO、HTTP SSE client、Runtime Fact 服务和 Rich
  Replay Projector；每个 Python 稳定事件在校验 schema、execution ID、event ID、顺序和终态后，先持久化
  Runtime Fact，再在提交后发布 Live。
- 稳定 Image 过程阶段为 `inputs_resolved`、`generation_started`、逐张
  `artifact_created`、`completed`/`failed`；History Replay 仅由已提交的事实恢复，不重调模型。
- 图片输入限制在当前 Run/session 可见、未删除、类型和预算合规的 Artifact；Agent observation 仅返回
  模式、生成数量和可复用 Artifact 摘要，不返回图片正文、Base64、上游 URL、locator、raw response 或完整 prompt。
- 图片输出作为正式 `image/png` Artifact 固化，metadata、Live `ARTIFACT_CREATED`、final fileList 和
  History Replay 使用同一 `image/v1` 预览 descriptor 与 capability 规则。
- `ArtifactContentAccessService` 的图片 preview 为准确 MIME 的受控二进制流，download 继续使用流式输出；每次
  metadata、preview、download 都重新执行 Run、Artifact、状态和物理 storage 检查。
- 前端只根据 `image/v1` 精确选择 `ImageArtifactRenderer`，通过受控文件 API 获取 Blob 并在关闭、切换、失败或
  卸载时释放 Object URL。未知 renderer/version fail closed，不按工具名、文件名、MIME 或动态 JSON 猜测渲染器。
- 工作台已迁入参考图队列、尺寸读取、Canvas 遮罩绘制/擦除/清空、红色合成图、批处理和画廊交互；浏览器不保存
  API Key、服务端 Base URL、上游 URL 或 localStorage 历史。

### 3.2 定向回归

- Python Image/Artifact 配置与图片核心定向测试：`29 passed`。
- Java `ExecutionLedgerReadAndReplayTest`：`4` 项通过，`0` 失败/错误/跳过；其中覆盖物理不可用图片
  Artifact 在 Replay 中降级为 `UNAVAILABLE`，且 Replay 不读取文件正文。
- 本阶段此前已完成 Image、Artifact、Replay、前端 Renderer/Runtime/工作台定向测试、前端 lint/build、
  `git diff --check` 和 OpenSpec strict validate。后续代码审阅期间无需为重复证明重新调用 Maven 或下载依赖。

### 3.3 真实服务验收标识

下列真实验收均在服务端私有模型配置下完成。本文不记录 API key、endpoint、数据库或对象存储凭证。

| 场景 | Run | Artifact | 验收结果 |
| --- | --- | --- | --- |
| Java Agent 文生图 | `616868e2-1ff0-4535-b52c-c2064d62780c` | `d0de754d69f541429e13910f079c8f4c` | Agent Rich Tool 完整生成、登记 Artifact、Live 与 Replay 可用。 |
| 工作台文生图 | `9cd5fdf2-62de-4921-a42f-0e2e1a272a1a` | `9fd1c12a8d46423ba647e6d2dbe6137a` | `COMPLETED`；验证输入解析、生成、Artifact、`image/v1`、metadata/preview/download 与 Replay。 |
| 工作台单参考图编辑 | `58aaa4bd-a7c4-4916-9e69-f0b329cc6f7d` | `c974a5ca5e3a4e1c99b8c3fb63b91195` | native edits 路径成功，输入 Artifact 关联与结果交付正确。 |
| 工作台遮罩编辑 | `92666bad-6682-4349-950e-d1047cb5f9ef` | `6089ab3ca5ce4609bb8f86e68aff2abb` | 遮罩作为有序 input Artifact 进入编辑路径并成功生成。 |
| 客户端断开后 Replay | `12f3db52-47cb-48a0-86b1-1fdec27fb910` | `2a0438f71ed543ff90f0f235296a47dc` | 客户端提前断开后 Run 仍完成；History Replay 为 `COMPLETED`、`historical=true`、`dataIncomplete=false`。 |

最后一次仅复用既有 Run 的运行时复测确认：

- 断线 Run 的 Replay 事件包含 `TOOL_STARTED`、`TOOL_PROGRESS`、`TOOL_RESULT`、`ARTIFACT_CREATED`、
  `RUN_COMPLETED`；preview 与 download 均为 `image/png`，字节数均为 `1,573,227`。
- 工作台文生图 Run 的稳定阶段为 `inputs_resolved`、`generation_started`、`artifact_created`、`completed`；
  Artifact 当前为 `AVAILABLE`，descriptor 为 `image/v1`。
- 上述公开 Replay 响应分别扫描 `storageKey`、`storageRef`、`locator`、`base64`、`data:image`、
  `rawResponse` 和上游 URL 形式，未命中敏感字段。

### 3.4 实际上游能力矩阵

| 能力 | 实测状态 | 说明 |
| --- | --- | --- |
| 文生图，`n=1` | 支持 | Responses 主路径被当前网关以不支持状态拒绝后，master 兼容 image-generation fallback 成功。 |
| 单参考图编辑 | 支持 | 通过 native edits 路径完成真实验收。 |
| 遮罩编辑 | 支持 | 通过 native edits multipart 路径完成真实验收。 |
| 同请求 `n=2` 多输出 | 受控失败 | 当前 provider/gateway 返回受控 `400`；没有为通过测试而缩小生产 timeout、输出预算或 Artifact 预算。 |
| 多参考图编辑 | 核心与测试已迁入，未取得 provider 成功证据 | 不得在项目介绍或后续验收中描述为已经真实通过。 |
| chat 多模态 fallback | 核心已迁入，当前 provider 未走通 | 保留为兼容降级分支，不能描述为当前网关已验证能力。 |

## 4. 本阶段尚未完成项及完成条件

- 用户尚未完成本次图片阶段源码审核、视觉效果验收与提交批准。完成条件是用户明确确认代码和真实效果，之后再
  按其指令提交、推送，并决定是否同步/归档 OpenSpec。
- 当前网关未成功支持同请求 `n=2` 多输出；完成条件是确认 provider 的实际参数合同并获得真实成功结果，或在
  独立版本中定义服务端拆分多次单图生成的明确产品语义。不得为了掩盖限制而把受控 `400` 标为成功。
- 多参考图编辑与 chat 多模态 fallback 尚无当前 provider 的成功验收。完成条件是使用同一正式
  Artifact/Ledger/Live/Replay 链路获得真实服务证据，且不泄露输入图片正文或内部存储字段。

## 5. 发现但不属于本阶段的问题

- 工作台真实 SSE 中 `TOOL_STARTED.association` 当前显示为 `ORPHAN`。这不影响已验证的 input Artifact、
  Python 调用、稳定过程事实、Artifact、Replay 或文件服务，但工作台并非 ReAct 原生 tool call。应在用户
  代码审核后单独决定是否将该关联投影调整为更直观的“工作台正式工具执行”语义；本阶段不擅自扩大范围。
- 当前项目仍是本地单用户信任边界，用户/租户级文件授权与删除 UI 不属于本阶段范围。
- 本项目既有开发配置的敏感信息治理仍应在独立阶段处理；本次未向版本控制新增图片模型密钥、endpoint、
  数据库或对象存储凭证，本文和公开运行输出也不记录这些值。

## 6. 已修复且不应重复挂账的中间故障

- Python Artifact Storage 初始只读取环境变量，Java 已写入 S3/MinIO 而 Python 回退到 Local，造成两端物理
  存储不一致。现已改为 `config/application.yaml -> config/application.local.yaml -> AI_AGENT_ARTIFACT_*`
  环境变量的覆盖顺序，Python 图片/Artifact 定向测试已通过。
- 上述配置错位引发的 `image_input_unavailable` 已在 S3 配置对齐后修复，不是当前图片编辑能力缺陷。
- 初始验收中 Java/Python 旧进程没有新路由；重启到当前已编译 classes 后已恢复，不是业务代码遗留问题。
- 初始 Replay 对未软删除但物理对象缺失的 Artifact 仍投影为 `AVAILABLE`。现已由
  `ReplayProjector` 在投影时仅执行 storage `inspect`：缺 locator/inspect 失败为 `UNAVAILABLE`，软删除为
  `NOT_FOUND`，成功 inspect 才为 `AVAILABLE`；真实服务和 Java 回归均已复测。

## 7. 当前用户审核停点

1. 审核 Python 图片核心是否保持 master 的完整请求/降级逻辑，以及本项目 Adapter 是否只承担输入输出、配置和
   协议边界职责。
2. 审核 Java Image execution、Artifact、Ledger、Replay 与工作台连接是否职责清晰，并重点确认 Replay 的
   当前存储可用性降级逻辑。
3. 在前端检查文生图、参考图编辑、遮罩编辑、过程展示、图片 Reader、下载和刷新后的历史；当前直接启动的
   Java 服务仍可通过 `http://127.0.0.1:8091` 访问。
4. 用户明确批准前，不得提交、推送、归档 OpenSpec、清理工作树或开启下一阶段。

## 8. 用户确认的后续产品与架构意向（非本阶段已实现能力）

> 本节记录 2026-08-30 代码审核后确认的设计判断，供后续窗口恢复上下文。它不是本阶段的完成事实，
> 不代表已经批准立即重构；开始新版本前仍须独立立项、审计影响范围并制定 OpenSpec。

### 8.1 两个入口共享图片内核，不共享产品语义

当前工作台直接调用 `image_generation_tool.executeRich(...)`，因此在数据模型和展示上被 Agent Tool
Invocation、通用 Runtime Event、通用 Replay、`RuntimeOperationList` 和通用 Artifact 文件卡的叙事强约束。
这对 Agent Runtime 的图片工具调用是正确的，但不应继续作为图片创作工作台的长期产品边界。

后续目标应调整为：

```text
Agent Runtime
  -> image_generation_tool（Agent Runtime Adapter）
  -> Image Generation Core

Image Workspace
  -> Image Workspace Application Service（Workspace Adapter）
  -> Image Generation Core
```

两条入口应复用 Python 图片生成核心、Java/Python 协议 Client、参考图/遮罩输入规范化、受控 Artifact
读写、对象存储、MIME/大小/Hash/文件命名、超时/兼容降级及必要的执行保障；工作台不应再以 Agent Tool
Invocation、通用 Runtime Replay 或普通 Agent UI 作为自己的业务模型和主展示。

### 8.2 Agent Runtime 与工作台的能力范围应刻意不同

- Agent Runtime 中的 `image_generation_tool` 当前重点是根据文字任务生成图片；其参数层已具备
  `referenceArtifactIds` / `maskArtifactIds`，但普通聊天入口尚没有“用户上传附件 -> 当前 Run input Artifact
  -> Agent Context”的正式链路，因此不能把普通 Agent 的图生图描述为已经完整对外可用。
- 图片工作台的定位是创作型垂直产品，应完整承接参考图队列、原图尺寸、Canvas 遮罩、擦除/清空、遮罩与
  参考图有序对应、图生图、变体/批处理、画廊和后续继续编辑等能力。它存在的意义正是完整释放图片核心中
  不适合先塞入普通 Agent Runtime 的能力。
- 后续普通 Runtime 可以新增“附件上传并登记为当前 Run 的 input Artifact”能力，但本轮不把主决策 Agent
  改造成自动理解图片的多模态 Agent。模型侧仅应获得受控附件清单（Artifact ID、文件名、MIME、大小、
  可消费能力等），由文本任务和工具契约决定是否调用图片工具；图片字节、Base64、内部 locator 和文件正文
  不得直接污染普通 Agent Context、Ledger、SSE、Replay 或长期记忆。

### 8.3 工作台后续应拥有独立持久化、过程与历史合同

工作台仍需要持久化、状态与可恢复性，但其权威产品事实不应是“筛选 `agentId=image_generation_workbench`
的通用 Run”。应先按产品语义建立轻量但明确的模型，例如：

```text
ImageWorkspaceSession
  -> ImageCreationTurn
       -> reference / mask input Artifact 有序关联
       -> output Artifact 有序关联
       -> parentArtifactId / rootArtifactId / 可选 batchId
       -> Workspace 专属状态、阶段与受控错误摘要
```

工作台的过程推送、历史查询和恢复应使用自己的 Workspace DTO / SSE / Replay（或等价查询投影）合同；可以
复用底层 SSE 传输、事务后发布、Artifact Content API 和对象存储检查，但不应将普通 `TOOL_STARTED` /
`TOOL_PROGRESS` / `TOOL_RESULT` 和 `RuntimeOperationList` 作为工作台主视觉。通用 Runtime 记录可保留为
开发诊断或可折叠“技术过程详情”，而不是创作体验的唯一骨架。

当前 `image_generation_execution` 的 `tool_invocation_id NOT NULL + UNIQUE + FK` 设计是 Agent Tool 执行投影，
对 Agent Runtime 仍有价值；它不是未来 Image Workspace 的创作会话/创作轮次模型。后续需决定其是否收敛为
图片核心执行记录，或由 Workspace 单独建立并关联自己的执行实体，不能把现有外键关系机械扩展为工作台的
主数据模型。

### 8.4 与隔壁 master 的对应判断

隔壁 master 也是“Agent Tool 与图片工作台共享 Python 图片生成核心、但工作台直接调用图片执行内核”的结构。
其工作台通过 `requestId + requestSource=workspace + 图片专属输出投影 + 文件 URL` 保存批次和分页历史，
而不是使用完整 Agent Run/Live/Replay 作为主产品模型；其前端聊天视觉也不等于服务端已经拥有自动多轮图片
记忆。该实现说明“专属工作台可独立于 Agent 入口”是合理方向，但不应照搬其 Base64 输入、裸 URL 持久化和
较弱文件治理。当前项目应保留 Artifact 身份、受控文件访问和物理可用性降级的优势。
