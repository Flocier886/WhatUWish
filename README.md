# AI Agent Station Study

一个面向 Agent 工程化实践的全栈项目，使用 Java 构建 Agent Runtime，以 Python 承载工具与多阶段 Rich Tool，以 React 工作台呈现实时执行、历史回放和文件交付。

项目关注的不只是“让模型调用工具”，还包括工具结果怎样支持模型继续决策、运行事实怎样可靠保存、用户怎样理解一次运行，以及生成文件怎样安全地预览和下载。当前主线围绕 ReAct、运行账本与记忆、DeepSearch / Report / Image Generation 和 Artifact 工作台持续演进。

> 本项目仍在开发中，运行能力、部署前提和未完成边界以当前代码与 `docs/` 内的专题交接为准。仓库默认配置不应包含 API Key、密码或个人环境地址。

## 项目亮点

### 面向决策的 ReAct 工具循环

Agent 根据当前任务、会话记忆和工具 observation 决定下一步。工具结果不仅返回成功或失败，还保留后续推理所需的摘要、证据、限制和产物引用。普通工具与 Python 工具都通过正式运行时接入，不把工具层当作测试辅助代码。

项目保留 Auto、Flow、Fixed 等既有执行策略，同时将新的能力建设集中在 ReAct Runtime。Skill 运行时采用 master-style 工具链，包含 Skill 发现、读取、目录浏览、搜索和受控脚本运行；旧的子空间执行链路默认禁用。

### 运行事实与模型上下文分层

项目把不同问题交给不同的数据模型处理，避免把数据库记录、模型输入和用户展示混为一谈：

| 模型 | 负责回答的问题 |
| --- | --- |
| Run / Tool Invocation Ledger | 一次运行发生了什么，工具请求和受控终态是什么 |
| Runtime Event Ledger | Rich Tool 在执行期间产生了哪些有序、可回放的过程事实 |
| DeepSearch / Report / Image Execution | 各 Rich Tool 自己的业务状态与执行结果 |
| Artifact Ledger | 真实文件的身份、来源、可见性、存储与可用性是什么 |
| Memory | 后续 Agent 执行可以复用哪些会话或长期经验 |
| Observation / Context | 模型当前决策需要看到哪些信息 |
| Runtime Event / Replay DTO | 前端可以安全展示哪些运行过程与结果 |

Rich Tool 的业务投影与通用运行事件账本分开保存；前端读取后端拥有的 Live / Replay 投影，不直接查询数据库或根据工具名称猜测动态 JSON。

#### 工作记忆怎样参与下一次执行

跨 Run 的记忆不是把整段历史无差别拼回 Prompt。运行时先依据会话和任务读取可用工作记忆，再将相关内容纳入当前 ReAct 上下文；运行中的记忆压缩与逐条持久化控制上下文长度，并保留后续恢复和追溯所需的结构。历史会话查询、当前 Run 事实和经验沉淀分别处理，避免把一个“大历史字符串”当作所有场景的存储模型。

Skill 经验沉淀也不直接把工具原始输出当成偏好。后台复盘链路基于运行结果提取可复用经验，并通过独立 Skill 存储进入后续工具发现流程。相关能力仍以记忆阶段交接记录为准。

#### Rich Tool 过程如何保持可靠

Rich Tool 常常跨越搜索、抓取、模型生成和文件保存等多个阶段。项目把 Python 执行协议适配到 Java Runtime，再由 Java 校验事件顺序、稳定身份和终态，并把受控事实写入通用账本。发布给浏览器的事件以成功持久化的事实为基础，因此 Live 流和 Replay 可以使用同一来源重建。

```text
Python Rich Tool SSE
  -> Java 协议适配与事件校验
  -> Runtime Event Ledger 追加事实
  -> Live SSE 投影
  -> Replay Mapper 重建相同展示合同
```

Python 原始 SSE、Prompt、完整模型响应和网页正文不作为普通用户的运行展示载荷。事件包含受限、版本化的 presentation 数据；客户端遇到未知版本时应降级展示，而不是把原始 JSON 暴露出来。

#### Artifact 怎样从工具结果变成可交付文件

Artifact 不等于某段工具输出里出现的文件名。只有工具显式声明、拥有稳定身份和必要元数据的真实文件才登记到 Artifact Ledger。Ledger 记录来源 Run、工具调用、可见性、角色、内部存储定位和删除 / 可用状态；运行事件与前端文件卡只接收经过筛选的公开投影。

用户的预览和下载由 Java 内容访问服务重新检查 Run 作用域、Artifact 是否可交付、软删除状态和当前物理内容状态，然后路由到本地或 S3 兼容 Store。文件 Renderer 由后端 `preview.kind` 与 `preview.schemaVersion` 驱动。工具的 Rich Tool 过程则使用独立 `presentation` 合同，两者不能互相推断或替代。

这条边界让文件读取与 Agent 决策各自使用合适的内容粒度：模型需要时可经 `artifact_read` 读取受限正文片段；用户主动打开文件时走预览 API；下载始终走受控流式文件服务。

#### 搜索与知识库解决不同问题

DeepSearch 面向公开互联网资料的发现、证据整理和研究交付；RAG 工具面向已经入库的内部知识。Agent 根据任务选择相应工具，不用内部知识检索代替最新公开信息搜索，也不会要求用户自行构造向量检索或 BM25 的底层参数。

现有 RAG 路径包含查询改写、向量召回、可选 BM25 关键词召回、RRF 融合与可选 Rerank。PgVector、Elasticsearch、RabbitMQ 和 BGE 服务均依部署和配置启用，不是每种本地运行模式都必须启动的依赖。

### Agent 配置装配与既有执行策略

项目保留一套从持久化配置装配 AI Client 的管理能力：Agent 关联 Client、模型、System Prompt、Advisor 和 MCP 工具配置；装配流程将配置转换为运行时可使用的 Spring AI Client。管理端 API 提供这些配置对象的创建、更新、查询和删除入口。

旧执行策略体现了项目从固定链路逐步演进到自主工具循环的过程：

| 执行方式 | 主要行为 | 适合的任务形态 |
| --- | --- | --- |
| Auto | 由分析、执行和质量监督等角色协作，并根据结果继续或结束 | 需要多角色协作的既有自动执行流程 |
| Flow | 先规划任务步骤，再按配置逐步调用 Client / MCP 并总结 | 步骤相对明确的流程编排 |
| Fixed | 按预先配置的 Client 顺序执行 | 链路稳定、过程简单的串联任务 |
| ReAct | 主 Agent 观察当前任务与工具结果，自主决定工具调用和停止时机 | 需要动态选择工具的开放任务 |

这些执行方式共存于一个持续演进的代码库中，并不意味着所有入口共享同一套运行合同。新版 Runtime Event 工作台与旧 SSE API 的职责不同；调用时应按具体 API 和 Agent Runtime 类型选择入口。

### MCP 与外部工具

Spring AI MCP 接入允许 Client 配置外部 MCP Server 工具。既有 Flow 路径可在规划和执行中使用 MCP；ReAct Runtime 则使用注册到自身工具目录的能力。MCP 配置与运行时工具目录具有不同作用域，不应默认认为某个旧 Agent 配置的 MCP 工具会自动出现在新版 Runtime Agent 中。

### RAG 的检索流程

知识增强链路从管理端文档上传开始：文档解析与分块后写入向量存储；启用异步索引时，RabbitMQ 消息驱动 Elasticsearch 文本索引更新。查询阶段可以组合向量召回和 BM25 关键词召回，再经 RRF 融合与 Rerank 形成面向 Agent 的证据摘要。

```text
文档上传 -> 文本解析 -> 分块 -> pgvector
                                  └-> RabbitMQ -> Elasticsearch（可选）

用户问题 -> 查询改写 -> 向量 / BM25 召回 -> RRF 融合 -> Rerank（可选） -> 受控证据 observation
```

知识标签与检索预算由服务端能力和已有知识库配置决定。Agent 不应猜测标签，也不应让模型直接构造 ES 查询或向量数据库表达式。

### 从搜索到研究交付的 DeepSearch

DeepSearch 由独立 Python 服务执行，覆盖查询需求分析、并发检索、来源筛选、安全网页抓取、证据整理、有限补查和研究摘要。研究结果及来源材料保存为 Artifact，模型 observation 保留继续决策所需的摘要和指引；完整网页正文不会直接塞入首次工具观察。

Java Runtime 消费 Python SSE 协议后，先持久化运行事实，再向前端发布过程事件。Live SSE 与 History Replay 使用一致的事件身份和版本化展示合同。客户端断开后可以读取已提交的历史事实回补界面。

### 基于材料生成正式交付物的 Report

Report 可以使用当前运行中可访问的文本 Artifact 作为输入，并生成 Markdown、HTML 或 HTML Slides。生成后的文件登记为正式 Artifact，可进入运行事件、最终交付区和历史回放。HTML Slides 是可预览的 HTML 幻灯片交付物，不应误认为 PowerPoint `.pptx` 文件。

### Agent 与独立工作台共用的图片生成

图片生成核心支持文生图、参考图编辑和遮罩编辑等已接入路径。Agent Runtime 将其作为 Rich Tool 使用，生成结果进入 Run 的工具事实与 Artifact 交付；独立图片工作台则提供 multipart 创作请求、创作历史和图片文件访问。

两种入口共享图片执行内核，但保持不同的运行语义：工作台创作不创建合成 Agent Run 或 Tool Invocation；图片预览和下载仍通过受控 Artifact API 完成。

### Artifact 文件服务与阅读体验

Artifact 内容访问由 Java 后端授权与存储适配器负责。Live、最终交付区和 Replay 使用统一文件投影；前端根据后端提供的预览类型与版本选择已注册 Renderer。当前重点覆盖安全 Markdown 阅读与图片预览，未知类型保持通用文件交付，不按 MIME、扩展名或工具名随意推测内容。

存储实现支持本地开发和 S3 兼容对象存储。`storageKey`、`storageRef`、对象 key、本地路径及 Artifact 正文不作为面向浏览器的字段公开。

## 架构概览

```mermaid
flowchart LR
    Browser[React 工作台]
    Java[Java Agent Runtime / API]
    Python[Python Tool Service]
    MySQL[(MySQL)]
    Redis[(Redis)]
    Vector[(PostgreSQL / pgvector)]
    Store[(Local / S3 兼容 Artifact Store)]
    LLM[模型与外部 Provider]

    Browser -->|HTTP / SSE / Replay| Java
    Java -->|工具执行 / Rich Tool SSE| Python
    Java --> MySQL
    Java --> Redis
    Java --> Vector
    Java --> Store
    Python --> Store
    Java --> LLM
    Python --> LLM
```

主要目录：

```text
ai-agent-station-study/
├── ai-agent-station-study-api/             # API 契约与 DTO
├── ai-agent-station-study-app/             # Spring Boot 应用与环境配置
├── ai-agent-station-study-case/            # 用例组装与执行入口
├── ai-agent-station-study-domain/          # Agent、Runtime、Ledger、Memory、Artifact 等领域逻辑
├── ai-agent-station-study-infrastructure/  # 数据库、缓存、外部服务和存储适配
├── ai-agent-station-study-trigger/         # HTTP / SSE 控制器
├── ai-agent-station-study-types/           # 公共类型
├── ai-agent-station-study-tools-python/     # FastAPI 工具与 Rich Tool 服务
├── frontend/                               # React + TypeScript 运行工作台
├── runtime/skills/                         # Agent 可使用的 Skill
└── docs/                                    # 交接文档、SQL、运维与设计资料
```

## 技术栈

| 部分 | 技术 |
| --- | --- |
| Java 服务 | Java 17、Spring Boot 3.4.3、Spring AI 1.1.0、Maven |
| Python 服务 | Python、FastAPI、Uvicorn、pytest、PyYAML |
| Web 工作台 | React 19、TypeScript、Vite、Vitest、Playwright |
| 关系数据 | MySQL 8 |
| 缓存与会话辅助 | Redis / Redisson |
| 向量检索 | PostgreSQL + pgvector |
| 可选检索与消息服务 | Elasticsearch、RabbitMQ、BGE Reranker |
| Artifact 存储 | 本地存储、S3 兼容存储（例如 MinIO） |
| 模型与搜索 | OpenAI 兼容模型服务、配置的搜索 Provider |

## 主要交互链路

### Agent Runtime 与 Live / Replay

```text
浏览器提交任务
  -> Java 创建 Run 并启动 ReAct 执行
  -> Agent 根据当前上下文调用 Java / Python 工具
  -> 工具返回 observation、结构化结果与可能的 Artifact
  -> Tool Invocation / Artifact Ledger / Runtime Event 按职责持久化
  -> Java 发布受控 SSE 投影
  -> 前端更新运行节点、状态和交付文件
  -> History Replay 从持久化事实重建同一运行视图
```

Live 和 Replay 都消费后端投影；Rich Tool 的过程展示使用版本化 `presentation` 合同，Artifact 文件预览使用独立的 `preview` 合同。展示合同不替代权威运行事实。

### DeepSearch、Report 与 Artifact

```text
ReAct Agent
  -> DeepSearch 搜索、筛选、抓取与研究整理
  -> 研究摘要 + 来源材料 Artifact
  -> 可选 Report 消费当前 Run 中的研究 Artifact
  -> Markdown / HTML / HTML Slides Artifact
  -> Live 交付区 / 最终 fileList / History Replay
  -> 后端受控 preview / download API
```

工具 observation 面向模型的后续决策；用户阅读文件时走 Artifact 内容访问服务。两种读取场景分离，避免把完整文件正文混入 SSE 或 Replay。

### 图片创作工作台

独立图片工作台的请求、执行历史和 Artifact scope 以 `executionId` 为中心。工作台入口不会为了复用 Agent Runtime 展示组件而构造虚假的 Run，也不写入 Agent Tool Invocation 或 Runtime Event。Agent 入口继续使用 Tool Invocation、Run Ledger、Runtime Event 与 Agent Artifact 绑定。两种入口共享执行内核和安全内容服务，各自维护真实的业务身份。

这一分层同时支持同一图片能力服务 Agent 工作和直接创作：Runtime 路径能参与 ReAct 决策并进入 Run Replay；工作台路径则有独立的分页历史、参考图片和遮罩输入登记、输出画廊及文件访问。

## 工具接入约定

项目新增工具时，先确定它属于普通工具还是有独立过程和交付价值的 Rich Tool，再确定模型需要看到的 observation 与用户需要看到的运行投影。Rich Tool 不应仅为了展示方便而增加一个动态 JSON 大字段；应让业务状态表、通用过程事实、Artifact Ledger 和展示投影各自保留明确责任。

一条典型的 Rich Tool 接入路径是：

1. 在 Python 侧实现业务执行、预算、输入校验、终态和受控错误语义。
2. 定义稳定的 SSE 事件顺序、事件身份和协作式取消行为。
3. 在 Java 侧增加专属工具适配器与业务执行投影；通用运行事件仍写入 Runtime Event Ledger。
4. 让 observation 留下 Agent 下一步需要的信息，同时不把完整正文、凭证或上游原始响应放入工具结果。
5. 只有展示价值稳定时才定义版本化 presentation；生成的真实文件再登记为 Artifact。
6. 验证 Live 与 Replay 语义一致，并检查失败、断连、软删除和文件不可用等末态。

普通工具保持简单，不需要为每个工具预建专属表或前端 Renderer。前端按后端投影合同渲染内容，不按工具名分支解析临时字段。

## 主要 API

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| `POST` | `/api/v1/runtime-events/run` | 启动 Agent Runtime SSE 执行 |
| `GET` | `/api/v1/runtime-events/agents` | 查询运行工作台可用 Agent |
| `GET` | `/api/v1/runtime-events/sessions` | 查询会话列表 |
| `GET` | `/api/v1/runtime-events/sessions/{sessionId}` | 查询会话历史 |
| `GET` | `/api/v1/runtime-events/runs/{runId}` | 读取单次 Run Replay |
| `GET` | `/api/v1/artifacts/runs/{runId}/{artifactId}` | 查询 Artifact metadata 与访问能力 |
| `GET` | `/api/v1/artifacts/runs/{runId}/{artifactId}/preview` | 获取受支持的文件预览 |
| `GET` | `/api/v1/artifacts/runs/{runId}/{artifactId}/download` | 流式下载 Artifact |
| `POST` | `/api/v1/image-generation-workbench/generations` | 提交独立图片创作请求 |
| `GET` | `/api/v1/image-generation-workbench/history` | 查询图片工作台历史 |
| `GET` | `/api/v1/tools` | Python 工具服务能力目录 |
| `POST` | `/api/v1/tools/execute` | 执行普通 Python 工具 |
| `POST` | `/api/v1/rich-tools/deep-search/stream` | 执行 DeepSearch SSE |
| `POST` | `/api/v1/rich-tools/report/stream` | 执行 Report SSE |
| `POST` | `/api/v1/rich-tools/image-generation/stream` | 执行图片生成 Rich Tool SSE |

管理端还提供 Agent、Client、Model、Prompt、Advisor、MCP、RAG 和 Draw.io 配置接口。详细参数以 `ai-agent-station-study-trigger` 中的 Controller 及 `ai-agent-station-study-api` DTO 为准。

### 启动 Runtime 执行

Runtime SSE 请求体沿用 Agent 请求 DTO 的核心字段。调用时使用 `/api/v1/runtime-events/run`，不要将旧的 `/api/v1/agent/auto_agent` 当作新版工作台运行入口：

```http
POST /api/v1/runtime-events/run
Content-Type: application/json
Accept: text/event-stream

{
  "aiAgentId": "runtime-agent-id",
  "sessionId": "session-001",
  "message": "调研主题并整理可追溯的结论",
  "maxStep": 6
}
```

响应通过 SSE 发布运行事件，并通过 `X-Run-Id`、`X-Request-Id` 响应头关联本次执行。具体事件字段以 Runtime Event v1 投影为准。浏览器工作台负责管理 SSE 状态和 Replay 回补；简单命令行调用可用支持 SSE 的 HTTP 客户端观察事件流。

### 查询历史与文件

会话历史由 `sessionId` 定位，单次执行的历史详情由 `runId` 定位。Artifact 内容 API 同时要求 Run 与 Artifact 身份，客户端不传物理路径：

```text
GET /api/v1/runtime-events/sessions/{sessionId}
GET /api/v1/runtime-events/runs/{runId}
GET /api/v1/artifacts/runs/{runId}/{artifactId}
GET /api/v1/artifacts/runs/{runId}/{artifactId}/preview
GET /api/v1/artifacts/runs/{runId}/{artifactId}/download
```

Artifact metadata 中的访问能力是当前投影，不是永久授权承诺；preview / download 仍由服务端重新检查文件状态和访问边界。被软删除或物理内容不可用的文件不会作为正常产物回退交付。

## 本地开发

### 环境要求

- JDK 17、Maven、Python 3、Node.js 和 npm。
- MySQL 与 Redis；RAG 向量检索需要 PostgreSQL + pgvector。
- 使用 BM25、异步索引或对应能力时，另需 Elasticsearch、RabbitMQ 或 BGE Reranker 服务。
- Agent 与 Rich Tool 需要可用模型 API；DeepSearch 还需要搜索 Provider 凭证。
- 项目包含 `xfg-wrench` BOM 依赖。若构建环境无法解析，请按 `pom.xml` 中的项目说明安装该依赖。

### 1. 准备配置与数据库

Java 按 `dev`、`prod`、`test` profile 加载项目运行配置，Python 服务使用 `config/application.yaml` 和本机覆盖文件。该仓库的 GitCode 开发副本保留本机运行所需配置；制作 GitHub 公开副本时，应从发布副本中排除 Java 的 `application-dev.yml`、`application-prod.yml`、`application-test.yml`，以及 Python 的 `config/application.yaml`、`config/application.local.yaml` 和其他本机配置文件。公开副本只保留不含真实连接信息的示例模板，不要求开发者为了推送而改动本地运行配置。

本机 Python 私有覆盖文件 `ai-agent-station-study-tools-python/config/application.local.yaml` 已由根 `.gitignore` 忽略。公开同步前还需检查 Git 历史；从当前树排除文件，并不会自动删除既有提交中的配置内容。

材料工具（含文档生成、Bash、代码执行）使用两端一致的服务间令牌。本机开发时，Java 在已忽略的 `ai-agent-station-study-app/config/application.local.yml` 设置 `conversation.material.bridge-token`，Python 在各自已忽略的 `config/application.local.yaml` 设置 `material-bridge.token`；两个值必须相同且非空。Java `dev` 配置会导入自己的本机文件，Python 由配置加载器读取自己的本机文件。部署时仍可在两个进程分别用 `AI_AGENT_MATERIAL_BRIDGE_TOKEN` 覆盖；更改配置后重启相应进程。普通 `web_search` 的 Java 请求超时由 `conversation.python-tool.web-search-timeout-seconds` 控制，默认 120 秒，以覆盖多来源顺序尝试。

当前 Java `dev` 配置已开放 `code_execution`、Bash 和 E2B 桌面；Python 侧也须在自己的本机 YAML 中设置 `code-execution.enabled: true`。本机配置已填写。部署时可用 `AI_AGENT_CODE_EXECUTION_ENABLED` 覆盖；明确设为 `false` 会关闭 Python 执行入口。`code_interpreter` 是另一个默认关闭的多步工具，须两端分别显式启用，不随单步执行自动开放。

Kernel 的 `reactor.agent-browser.enabled` 和 `api-key` 也在 Java 的本机私密配置中；Python 不读取或保存 Kernel Key。云端浏览器自身的站点登录态仍需另行管理。

数据库脚本位于 `docs/sql/`。项目当前没有统一自动迁移框架；首次部署或升级时，应根据目标版本的阶段交接确认并按要求执行对应 SQL。

本项目的本机 Java profile 与 Python 配置按当前开发环境维护。若从公开 GitHub 副本重新搭建环境，需要自行提供数据库、模型、搜索 Provider 和对象存储配置；公开副本不包含本项目私有开发配置。共享部署环境的密钥应由部署平台 Secret 管理。

### 2. 构建和运行 Java 服务

在仓库根目录构建：

```bash
mvn clean package -DskipTests
```

运行开发配置（默认 profile 为 `dev`，端口 `8091`）：

```bash
cd ai-agent-station-study-app
mvn spring-boot:run -Dspring-boot.run.profiles=dev
```

### 3. 安装并运行 Python 工具服务

```powershell
cd ai-agent-station-study-tools-python
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
.\start-local.ps1
```

第一次启动时，脚本会在缺少本机配置的情况下从 `config/application.local.example.yaml` 创建 `config/application.local.yaml`。编辑该本机文件填写搜索 Provider、DeepSearch Research LLM、Report LLM、图片模型和 S3 兼容存储等所需配置。未使用的能力可不配置对应服务凭证。该文件由 Git 忽略，默认服务监听 `http://127.0.0.1:18081`，健康检查为 `GET /api/v1/health`。

### 4. 安装并运行前端

```bash
cd frontend
npm install
npm run dev
```

Vite 开发服务器默认监听 `http://127.0.0.1:5173`。前端通过 Vite 代理访问 Java API；如后端端口不同，检查 `frontend/vite.config.ts`。

## 测试与质量检查

Java 多模块测试：

```bash
mvn test
```

Python 工具服务测试：

```bash
cd ai-agent-station-study-tools-python
pytest
```

前端检查、单元测试和生产构建：

```bash
cd frontend
npm run lint
npm test -- --run
npm run build
```

不同阶段采用定向验证、集成运行或真实服务验收，具体通过项与未验证范围见相应交接文档；单次测试通过不等于所有外部 Provider、部署配置和模型能力均已验收。

涉及数据库结构的 Runtime 能力必须先将当前版本要求的 SQL 应用到目标数据库，再运行相应 Java / Python / 前端验证。Rich Tool 的端到端验收还应检查 Agent 收到的 observation、Artifact 归属、持久化后的 Replay，以及客户端断开和文件失效时的行为。

## 安全与产品边界

- GitCode 私有开发副本可以保留本机所需的运行配置；同步公开 GitHub 副本时，排除带连接信息的 Java profile 与 Python 默认 / 本机配置，不把真实模型 API Key、搜索 Key、数据库密码、RabbitMQ / MinIO 凭证、内网 IP 或个人部署地址带入公开树或历史。
- 前端只消费后端提供的 API、SSE 和 Replay，不直接读数据库、Artifact 目录、`storageKey`、`storageRef` 或对象存储地址。
- Tool observation、Ledger、Memory、Artifact 和 Runtime presentation 各自承担不同职责；不要用完整原始响应或文件正文充当用户事件。
- 当前项目面向本地开发和单用户信任边界。多用户 / 多租户授权、用户删除 UI 和生产级文件治理仍需独立建设，不能把当前状态描述成已实现。
- 本地 MinIO、模型服务和 Python Provider 凭证属于私有运行配置。密钥一旦进入 Git 历史，即使从当前文件删除，也仍可通过历史提交获取，应立即撤销并轮换；公开 GitHub 副本需要独立检查历史，不能只检查最新文件。

## 当前范围

已经形成并持续维护的产品链路包括 ReAct / Skill Runtime、Ledger 与 Memory、DeepSearch 研究交付、Report Artifact、图片生成 Runtime 与独立创作工作台、Artifact 文件服务和 Live / Replay 工作台。当前优先级、各阶段真实验收事实以及需要继续处理的问题集中记录在专题 handoff，README 不代替这些验收记录。

以下能力仍需独立设计或完善，不应从已有组件推断为完成：

- 多用户与租户归属、完整主体授权和用户删除界面。
- 通用运行中 SSE 恢复订阅，以及所有工具统一的中断恢复策略。
- 对所有文件格式提供专属阅读器；目前只对具有稳定合同的内容形态开放预览。
- 所有模型 Provider 的每种参数组合、图片多模态与输出数量能力。
- 完整生产级部署基线、自动化数据库迁移和密钥管理平台。

部署、API、数据库脚本和实际验收均需对应到具体版本；公开展示时应以当前同步的代码和 handoff 为准，而不是根据路线图提前宣称能力。

## 项目文档

- [当前开发路线与交接入口](docs/post-memory-development-roadmap.md)
- [前端 Runtime Event / Replay 约束](docs/frontend-ledger-output-handoff.md)
- [DeepSearch Rich Tool Runtime](docs/rich-tool-runtime-release-handoff.md)
- [Report Rich Tool](docs/report-rich-tool-release-handoff.md)
- [Artifact 文件服务与交付体验](docs/artifact-content-access-release-handoff.md)
- [Artifact Renderer 与阅读体验](docs/artifact-renderer-experience-release-handoff.md)
- [Artifact 对象存储和历史迁移](docs/artifact-object-storage-runtime-release-handoff.md)
- [图片生成 Rich Tool 与工作台](docs/image-generation-rich-tool-release-handoff.md)
- 其他专题交接、数据库脚本和运维文档见 [`docs/`](docs/)。

## 许可证与致谢

根 `pom.xml` 声明 Apache License 2.0。项目实践参考 Spring AI、小傅哥的 DDD / xfg-wrench 工程及相关社区资料。第三方组件和参考内容请遵循各自许可证。
