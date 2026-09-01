# 新增 Python Tool 服务工程与首批通用工具设计

## 1. 设计目标
本次设计要解决的核心问题不是“把工具改成 Python 写”，而是建立一层长期可扩展、可服务化、可被 Skill 复用的 Tool 能力底座：

- Java 侧负责 Agent 调度、上下文、Ledger、Memory、Tool 编排
- Python 侧负责工具实现与第三方生态接入
- Java 与 Python 通过 FastAPI 暴露的标准 HTTP 接口交互

最终目标是让 Tool 成为 Skill 的原子能力，而不是一堆零散实现。

## 2. 总体分层

```text
用户请求
  -> Java Agent Runtime
     -> Tool Router / Tool Client
        -> Python FastAPI Tool Service
           -> Tool Registry
              -> 具体 Tool 实现
     -> Ledger / Memory / Artifact
```

职责边界如下：

- Java
  - 决定何时调用 Tool
  - 透传 `sessionId / runId / requestId / traceId / toolCallId / step`
  - 接收 Tool 结果并继续驱动 Agent 链路
  - 后续将结果继续接入 Ledger / Artifact

- Python
  - 暴露 FastAPI Tool 服务
  - 实现具体工具逻辑
  - 做参数校验、异常处理、统一响应包装

## 3. 工程目录设计
Python Tool 服务工程放在仓库根目录一级子目录，与现有模块同级，例如：

```text
ai-agent-station-study/
  ai-agent-station-study-api/
  ai-agent-station-study-app/
  ai-agent-station-study-domain/
  ai-agent-station-study-infrastructure/
  ai-agent-station-study-tools-python/
    README.md
    requirements.txt
    app/
      main.py
      api/
        routes.py
      runtime/
        registry.py
        models.py
        errors.py
        context.py
      tools/
        web_search.py
        web_fetch.py
        file_read.py
        file_write.py
        json_extract.py
        artifact_save.py
      tests/
```

这样做的好处：

- Python 工程边界清楚
- 不污染 Java 多模块结构
- 后续可独立运行、独立调试、独立部署

## 4. 运行方式设计
本次采用 FastAPI 服务方式，而不是 Java 本地直接执行 Python 进程。

原因：

- 服务边界更稳定
- 更适合后续扩展工具数量
- 更适合联调、测试、观察日志
- 更适合未来独立部署或远程部署

首版采用本地服务模式即可：

- Python 工程启动 FastAPI 服务
- Java 通过 HTTP 调用
- Tool 服务同步返回结果

本次不引入：

- gRPC
- 分布式 Worker
- 消息队列异步 Tool 平台

## 5. API 设计

### 5.1 核心接口
建议首版统一为单入口，例如：

- `POST /api/v1/tools/execute`

后续若有需要，可补：

- `GET /api/v1/tools`
- `GET /api/v1/health`

### 5.2 请求结构
Java -> Python Tool 服务请求建议为：

```json
{
  "toolName": "web_search",
  "arguments": {},
  "context": {
    "sessionId": "",
    "runId": "",
    "requestId": "",
    "traceId": "",
    "toolCallId": "",
    "step": 1,
    "agentId": ""
  }
}
```

### 5.3 响应结构
Python Tool 服务 -> Java 统一响应：

```json
{
  "success": true,
  "output": "面向 LLM 的简洁文本",
  "structured": {},
  "artifacts": [],
  "errorCode": null,
  "errorMessage": null,
  "metadata": {}
}
```

字段职责：

- `success`
  - 是否执行成功
- `output`
  - 面向 LLM 的简洁描述
- `structured`
  - 面向程序消费的结构化结果
- `artifacts`
  - 可继续沉淀为 Ledger Artifact 的结果引用
- `errorCode / errorMessage`
  - 失败场景说明
- `metadata`
  - 调试、统计、扩展字段

## 6. Tool 抽象设计
每个 Tool 建议统一遵循：

```text
Tool
  - name
  - description
  - input schema
  - execute(request) -> response
```

Python 侧建议具备：

- Tool 注册中心
- 统一请求模型
- 统一响应模型
- 统一异常模型

后续新增工具时只需要：

1. 新增工具文件
2. 注册工具
3. 补测试

## 7. 首批工具设计

### 7.1 web_search
职责：

- 根据关键词返回候选搜索结果列表

输入：

- `query`
- `limit`

输出：

- `output`
- `structured.results[]`
  - `title`
  - `url`
  - `snippet`

### 7.2 web_fetch
职责：

- 读取网页正文并清洗文本

输入：

- `url`

输出：

- `output`
- `structured`
  - `url`
  - `title`
  - `content`

### 7.3 file_read
职责：

- 安全读取允许目录内文件

输入：

- `path`

约束：

- 必须限制在允许工作区内

### 7.4 file_write
职责：

- 在允许目录内写入文件

输入：

- `path`
- `content`
- `mode`

约束：

- 必须限制在允许工作区内

### 7.5 json_extract
职责：

- 从 JSON 或文本中抽取指定字段

输入：

- `content`
- `schemaHint` 或 `fields`

### 7.6 artifact_save
职责：

- 按统一规范落产物并返回引用信息

作用：

- 为后续 Ledger Artifact 接入提供统一入口

## 8. Java 接入设计
Java 侧后续至少需要新增：

- Python Tool Client
- FastAPI 服务地址配置
- 标准请求构造器
- 标准响应解析器
- 调用失败统一兜底逻辑

Java 不关心 Python 工具内部怎么实现；
Python 也不关心 Java 的内部 Bean 与领域模型；
两边只通过 HTTP 协议交互。

## 9. Ledger 预留点
本次不要求立即将 Python Tool 服务完整打通到 Ledger，但要明确预留：

- 请求透传 `sessionId / runId / requestId / traceId / toolCallId / step`
- 响应中的 `artifacts` 字段后续可映射为 `artifact_ledger`
- `metadata` 可记录 URL、文件路径、耗时等调试与审计信息

## 10. 安全与边界
首版必须控制的风险：

- 文件访问只允许在受控目录内
- 外部 HTTP 请求要有超时
- 工具异常不能导致整个 Agent Runtime 崩掉
- 工具返回要统一，不能随意抛裸异常

本次刻意不做：

- 复杂沙箱
- 多租户权限系统
- 分布式执行平台

## 11. 演进路径
本次完成后，后续可以自然演进为：

1. 扩展更多通用工具
2. 扩展业务型工具
3. 将 Tool 服务结果与 Ledger Artifact 深度打通
4. 在 Tool 之上发展 Skill

## 12. 设计结论
本次最关键的设计决策有两个：

- Python 工具工程放在仓库根目录一级子目录，与 Java 各模块同级
- Java 通过 FastAPI 暴露的 Tool 服务调用 Python，而不是本地直调脚本

这样做完后，项目会获得一个更稳定、更清晰、更适合长期扩展的 Tool 能力底座。
