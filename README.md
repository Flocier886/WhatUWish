# AI Agent Station Study

基于 **Spring Boot 3 + Spring AI + DDD 分层架构** 的智能体（Agent）学习与实战项目。项目实现了从智能体配置、装配、调度到多策略执行的完整链路，并集成 RAG 知识库、MCP 工具调用、短期会话记忆等能力，可作为 AI Agent 工程化落地的参考实现。

---

## 项目简介

本项目是一个可配置、可扩展的 **AI 智能体平台**，核心目标包括：

- **智能体装配（Armory）**：从数据库加载 Agent / Client / Model / Advisor / MCP 等配置，动态构建 Spring AI `ChatClient` 实例并注册到 Spring 容器。
- **多策略执行引擎**：支持 Auto（自主多轮）、Flow（流程编排）、Fixed（固定链路）三种执行策略，通过策略模式按需调度。
- **流式对话体验**：对外提供 SSE（Server-Sent Events）流式接口，前端可实时展示分析、执行、监督等各阶段输出。
- **RAG 增强检索**：支持向量检索（PgVector）、关键词召回（Elasticsearch BM25）、查询改写、RRF 融合与 BGE 精排。
- **短期会话记忆**：基于 Redis 存储多轮对话，超出窗口时自动压缩并通过 LLM 生成摘要，供后续轮次引用。
- **可视化管理**：提供 Admin REST API 及 Draw.io 流程图配置导入，便于运维与 Agent 编排。

---

## 技术栈

| 类别 | 技术 |
|------|------|
| 语言 / 运行时 | Java 17 |
| 框架 | Spring Boot 3.4.3、Spring AI 1.1.0 |
| 架构 | DDD 分层 + 策略树（xfg-wrench） |
| 关系型数据库 | MySQL 8（Agent 元数据） |
| 向量数据库 | PostgreSQL + PgVector |
| 缓存 / 记忆 | Redis（Redisson） |
| 消息队列 | RabbitMQ（RAG 文档异步同步 ES） |
| 搜索引擎 | Elasticsearch（BM25 关键词召回） |
| 精排服务 | BGE Reranker |
| 构建工具 | Maven |
| 容器化 | Docker / Docker Compose |

---

## 模块结构

```
ai-agent-station-study/
├── ai-agent-station-study-api           # 对外 API 接口定义、DTO、统一响应
├── ai-agent-station-study-app           # Spring Boot 启动模块、配置、Docker 打包
├── ai-agent-station-study-domain        # 领域层：Agent 装配、执行策略、RAG、记忆
├── ai-agent-station-study-infrastructure # 基础设施：MyBatis DAO、Redis、事件发布
├── ai-agent-station-study-trigger       # 触发器层：HTTP Controller（用户端 + 管理端）
├── ai-agent-station-study-types         # 公共类型：常量、异常、枚举
└── docs/dev-ops/                        # 运维脚本、Docker Compose、前端对话页
```

### 分层职责

| 模块 | 职责 |
|------|------|
| **trigger** | 接收 HTTP 请求，参数校验，调用领域服务 |
| **api** | 定义服务契约与数据传输对象，供 trigger 与 domain 解耦 |
| **domain** | 核心业务逻辑：装配、调度、执行策略、RAG、记忆 |
| **infrastructure** | 持久化、Redis、消息队列等外部依赖适配 |
| **app** | 应用启动、数据源、线程池、Spring AI Bean 配置 |
| **types** | 跨模块共享的基础类型 |

---

## 核心功能

### 1. 智能体装配（Armory）

装配流程采用 **策略树** 依次完成：

```
RootNode → AiClientApiNode → AiClientModelNode → AiClientToolMcpNode → AiClientAdvisorNode → AiClientNode
```

- 从 MySQL 加载指定 Agent 关联的 Client、Model、System Prompt、Advisor、MCP 工具等配置。
- 动态创建 `ChatClient` Bean 并注入 Spring 容器，供执行阶段按 Client ID 获取。
- 调用 `POST /api/v1/agent/armory_agent` 完成单个 Agent 装配；也可批量装配所有可用 Agent。

### 2. 三种执行策略

调度器 `AgentDispatchService` 根据 Agent 配置的 `strategy` 字段，路由到对应策略实现：

| 策略 Bean 名称 | 说明 | 适用场景 |
|----------------|------|----------|
| `autoAgentExecuteStrategy` | **Auto 自主多轮**：分析 → 执行 → 质量监督，循环至完成或达到 maxStep | 复杂任务自主拆解与迭代 |
| `flowAgentExecuteStrategy` | **Flow 流程编排**：MCP 工具分析 → 任务规划 → 步骤解析 → 逐步执行 → Flow 总结 | 需要工具调用与结构化流程的任务 |
| `fixedAgentExecuteStrategy` | **Fixed 固定链路**：按配置顺序依次调用多个 Client，简单串联对话 | 固定问答链、轻量场景 |

#### Auto 策略执行链路

```
Step1 任务分析（TASK_ANALYZER_CLIENT）
  → Step2 精准执行（PRECISION_EXECUTOR_CLIENT）
  → Step3 质量监督（QUALITY_SUPERVISOR_CLIENT）
  → Step4 执行摘要（循环或结束）
```

#### Flow 策略执行链路

```
Step1 MCP 工具能力分析（TOOL_MCP_CLIENT）
  → Step2 任务规划（PLANNING_CLIENT）
  → Step3 步骤解析
  → Step4 逐步执行（EXECUTOR_CLIENT + MCP 工具）
  → Step5 Flow 总结（FLOW_SUMMARY_CLIENT）
```

### 3. RAG 知识库

支持三种 Advisor 类型的知识增强：

| Advisor 类型 | 能力 |
|--------------|------|
| `ChatMemory` | 内存级上下文记忆 |
| `RagAnswer` | 基础向量检索（PgVector） |
| `RagAnswerAdvance` | 查询改写 + 向量检索 + 可选 BM25 + 可选 BGE 精排 + RRF 融合 |

**知识入库流程：**

1. 上传文档（支持 Tika 解析多种格式）。
2. 文档分块（TokenTextSplitter）并写入 PgVector。
3. 通过 RabbitMQ 异步同步分块至 Elasticsearch，供 BM25 关键词召回。
4. 检索时可配置 TopK、知识库标签过滤、精排候选数等参数。

### 4. MCP 工具集成

- 支持为 Client 配置 MCP（Model Context Protocol）工具服务。
- Flow 策略在 Step1 先分析可用 MCP 工具能力，再在 Step4 执行阶段按需调用。
- 工具配置通过管理端 API 维护。

### 5. 短期会话记忆

基于 **Redis + Redisson** 实现：

- 按 `sessionId` 存储多轮 Q/A 记录。
- 超出配置窗口（默认 8 轮）时，保留最近若干轮并对溢出部分调用 LLM 生成摘要。
- Auto / Flow 策略在执行前自动注入历史摘要与最近对话，执行后写回本轮结果。
- 配置项见 `application-*.yml` 中 `memory.short-term` 节点。

### 6. 流式输出（SSE）

`POST /api/v1/agent/auto_agent` 返回 `ResponseBodyEmitter`，以 SSE 格式推送：

- 各阶段结构化结果（分析、执行、监督、总结等）。
- 最终结果与完成标识（`complete` 类型）。

前端对话页位于 `docs/dev-ops/nginx/html/index.html`，可直接对接该接口展示 Markdown 渲染后的流式内容。

### 7. 管理端 API

| 路径前缀 | 功能 |
|----------|------|
| `/api/v1/admin/ai-client` | AI Client 配置管理 |
| `/api/v1/admin/ai-client-model` | 模型配置管理 |
| `/api/v1/admin/ai-client-system-prompt` | 系统提示词管理 |
| `/api/v1/admin/ai-client-advisor` | Advisor（记忆 / RAG）配置 |
| `/api/v1/admin/ai-client-tool-mcp` | MCP 工具配置 |
| `/api/v1/admin/ai-client-rag-order` | RAG 知识库订单与文档上传 |
| `/api/v1/admin/ai-agent-draw` | Draw.io 流程图配置导入 / 解析 |

### 8. Draw.io 可视化编排

支持将 Draw.io 绘制的 Agent 流程图配置导入系统，自动解析 Agent 元数据与 Client 编排关系，降低手工配置成本。

---

## 架构示意

```mermaid
flowchart TB
    subgraph Client["客户端"]
        Web["Web 对话页 / 第三方调用方"]
    end

    subgraph Trigger["trigger 层"]
        AgentCtrl["AiAgentController"]
        AdminCtrl["Admin Controllers"]
    end

    subgraph Domain["domain 层"]
        Dispatch["AgentDispatchService"]
        Armory["ArmoryService"]
        Auto["AutoAgentExecuteStrategy"]
        Flow["FlowAgentExecuteStrategy"]
        Fixed["FixedAgentExecuteStrategy"]
        Memory["MemoryService"]
        Rag["RagService"]
    end

    subgraph Infra["infrastructure 层"]
        Repo["AgentRepository"]
        Redis["RedissonService"]
        DAO["MyBatis DAO"]
    end

    subgraph External["外部依赖"]
        MySQL[(MySQL)]
        PG[(PgVector)]
        ES[(Elasticsearch)]
        MQ[(RabbitMQ)]
        LLM["OpenAI 兼容 API"]
        MCP["MCP Server"]
    end

    Web --> AgentCtrl
    Web --> AdminCtrl
    AgentCtrl --> Dispatch
    AgentCtrl --> Armory
    AdminCtrl --> Rag
    Dispatch --> Auto & Flow & Fixed
    Auto & Flow --> Memory
    Armory --> Repo
    Memory --> Repo
    Rag --> Repo
    Repo --> DAO & Redis
    DAO --> MySQL
    Repo --> PG & ES & MQ
    Auto & Flow & Fixed --> LLM
    Flow --> MCP
```

---

## 快速开始

### 环境要求

- JDK 17+
- Maven 3.6+
- MySQL 8
- Redis 6+
- PostgreSQL（含 pgvector 扩展，用于向量存储）
- （可选）RabbitMQ、Elasticsearch、BGE Reranker 服务

### 1. 克隆项目

```bash
git clone <your-repo-url>
cd ai-agent-station-study
```

### 2. 启动基础中间件（可选）

项目提供了 Docker Compose 脚本，可快速启动 MySQL、Redis 等：

```bash
cd docs/dev-ops
docker-compose -f docker-compose-environment.yml up -d
```

> Docker 使用说明参考：[bugstack Docker 教程](https://bugstack.cn/md/road-map/docker.html)

### 3. 配置应用

编辑 `ai-agent-station-study-app/src/main/resources/application-dev.yml`，按实际环境修改：

```yaml
spring:
  datasource:
    mysql:
      url: jdbc:mysql://localhost:3306/ai-agent-station?...
      username: your_username
      password: your_password
    pgvector:
      url: jdbc:postgresql://localhost:5432/ai-rag-knowledge
      username: postgres
      password: your_password
  ai:
    openai:
      base-url: https://your-openai-compatible-api
      api-key: your-api-key

redis:
  sdk:
    config:
      host: localhost
      port: 6379
```

> **注意**：请勿将真实密钥提交到版本库。生产环境建议使用环境变量或配置中心。

### 4. 编译运行

```bash
# 根目录编译
mvn clean install -DskipTests

# 启动应用
cd ai-agent-station-study-app
mvn spring-boot:run
```

默认端口：**8091**

### 5. 装配并调用 Agent

```bash
# 1. 装配智能体（将 DB 配置加载为运行时 ChatClient）
curl -X POST http://localhost:8091/api/v1/agent/armory_agent \
  -H "Content-Type: application/json" \
  -d '{"agentId": "your-agent-id"}'

# 2. 查询可用智能体列表
curl http://localhost:8091/api/v1/agent/query_available_agents

# 3. 流式对话（SSE）
curl -X POST http://localhost:8091/api/v1/agent/auto_agent \
  -H "Content-Type: application/json" \
  -d '{
    "aiAgentId": "your-agent-id",
    "message": "你好，请介绍一下你自己",
    "sessionId": "session-001",
    "maxStep": 3
  }'
```

### 6. Docker 部署

```bash
cd ai-agent-station-study-app
mvn clean package -DskipTests
sh build.sh

# 或使用 docs/dev-ops 下的 compose
cd docs/dev-ops
docker-compose -f docker-compose-app.yml up -d
```

---

## 主要 API 一览

### 用户端

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/v1/agent/auto_agent` | 智能体流式执行（SSE） |
| POST | `/api/v1/agent/armory_agent` | 装配指定智能体 |
| GET | `/api/v1/agent/query_available_agents` | 查询已装配的可用智能体 |

#### auto_agent 请求体

```json
{
  "aiAgentId": "智能体 ID",
  "message": "用户输入",
  "sessionId": "会话 ID（用于短期记忆）",
  "maxStep": 3
}
```

### 管理端

管理端接口均位于 `/api/v1/admin/` 下，提供 Client、Model、Prompt、Advisor、MCP、RAG、Draw 等资源的 CRUD 与文件上传能力。详细字段请参考 `ai-agent-station-study-api` 模块中的 DTO 定义。

---

## 配置说明

| 配置项 | 说明 | 默认值（dev） |
|--------|------|---------------|
| `server.port` | 服务端口 | 8091 |
| `memory.short-term.ttl-seconds` | 短期记忆 TTL（秒） | 259200（3 天） |
| `memory.short-term.default-window-size` | 记忆窗口大小 | 8 |
| `memory.short-term.retain-ratio` | 压缩后保留比例 | 0.75 |
| `memory.short-term.summary.model` | 摘要生成模型 | gpt-4.1 |
| `rerank.base-url` | BGE 精排服务地址 | — |
| `bm25.es.base-url` | Elasticsearch 地址 | — |
| `bm25.es.index` | BM25 索引名 | rag_knowledge_v1 |

---

## 测试

```bash
# 运行全部测试
mvn test

# 运行指定测试类
mvn test -pl ai-agent-station-study-app -Dtest=MemoryServiceTest
```

项目包含 Memory 服务、RAG、Spring AI MCP 等相关单元 / 集成测试，位于 `ai-agent-station-study-app/src/test` 目录。

---

## 目录说明

```
docs/dev-ops/
├── docker-compose-environment.yml      # MySQL / Redis 等基础环境
├── docker-compose-app.yml              # 应用容器编排
├── app/start.sh | stop.sh              # 应用启停脚本
├── mysql/sql/                          # 数据库初始化脚本
└── nginx/html/index.html               # AI Agent 流式对话前端页面
```

---

## DDD 学习参考

本项目采用 DDD 分层架构，相关教程：

- [DDD 概念理论](https://bugstack.cn/md/road-map/ddd-guide-01.html)
- [DDD 建模方法](https://bugstack.cn/md/road-map/ddd-guide-02.html)
- [DDD 工程模型](https://bugstack.cn/md/road-map/ddd-guide-03.html)
- [DDD 架构设计](https://bugstack.cn/md/road-map/ddd.html)
- [DDD 建模案例](https://bugstack.cn/md/road-map/ddd-model.html)

---

## 许可证

Apache License 2.0

---

## 致谢

- 架构与 DDD 实践参考 [小傅哥 bugstack](https://bugstack.cn) 系列教程
- 策略树框架 [xfg-wrench](https://gitcode.net/KnowledgePlanet/ai-agent-station)
- Spring AI 官方文档与社区
