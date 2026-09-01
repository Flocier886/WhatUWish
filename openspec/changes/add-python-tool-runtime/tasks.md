# 新增 Python Tool 服务工程与首批通用工具任务拆解

## 进度
- [x] 1. 新增根目录级 Python Tool 服务工程
- [x] 2. 搭建 FastAPI Tool 服务基础骨架
- [x] 3. 实现首批通用工具
- [x] 4. 预留 Java HTTP 接入与 Ledger 扩展边界
- [x] 5. 补充测试、示例与说明文档

## 1. 新增根目录级 Python Tool 服务工程
- [x] 在仓库根目录新增与 `ai-agent-station-study-app` 同级的 Python 工程目录
- [x] 建立 `app / api / runtime / tools / tests` 基础结构
- [x] 新增 `README.md`
- [x] 新增 `requirements.txt`
- [x] 明确 Python 版本与启动方式

## 2. 搭建 FastAPI Tool 服务基础骨架
- [x] 新增 FastAPI 启动入口
- [x] 新增健康检查接口
- [x] 新增统一 Tool 执行接口 `POST /api/v1/tools/execute`
- [x] 新增 Tool 注册中心
- [x] 新增统一请求模型、响应模型、错误模型
- [x] 新增统一异常处理

## 3. 实现首批通用工具
- [x] 实现 `web_search`
- [x] 实现 `web_fetch`
- [x] 实现 `file_read`
- [x] 实现 `file_write`
- [x] 实现 `json_extract`
- [x] 实现 `artifact_save`

### 3.1 工具实现要求
- [x] 每个工具具备统一 `name / description / execute`
- [x] 每个工具返回统一响应结构
- [x] 每个工具补必要中文注释
- [x] 每个工具做基础参数校验
- [x] 每个工具稳定返回 `errorCode / errorMessage`

### 3.2 边界控制要求
- [x] `file_read` 仅允许读取受控目录
- [x] `file_write` 仅允许写入受控目录
- [x] `web_search / web_fetch` 具备超时控制
- [x] `artifact_save` 返回可追踪的产物引用信息

## 4. 预留 Java HTTP 接入与 Ledger 扩展边界
- [x] 明确 Java -> FastAPI 的请求协议
- [x] 明确 FastAPI -> Java 的响应协议
- [x] 明确必须透传的上下文字段
- [x] 预留 Java Tool Client 接入点
- [x] 预留 Ledger Artifact 映射点
- [x] 确认 `sessionId / runId / requestId / traceId / toolCallId / step` 可贯穿整个调用过程

## 5. 补充测试、示例与说明文档
- [x] 补 Runtime 请求解析与响应封装测试
- [x] 补首批工具最小可用测试
- [x] 提供至少一个端到端调用示例
- [x] 在 `README` 中说明如何启动 FastAPI 服务、如何新增工具、如何联调
- [x] 记录当前阶段刻意不做的事项，避免范围失控

## 当前阶段刻意不做
- [x] 不实现完整 Skill 系统
- [x] 不实现大量业务工具
- [x] 不引入复杂分布式 Tool 平台
- [x] 不实现复杂权限隔离

## 完成标准
- [x] 根目录级 Python Tool 服务工程已建立
- [x] FastAPI Tool 服务可独立启动
- [x] Java / Python 之间的 HTTP 协议已明确
- [x] 首批通用工具已具备最小可用能力
- [x] 响应结构已能支撑后续 Ledger / Artifact 扩展
- [x] 后续 Skill 开发可以直接复用这些 Tool 原子能力
