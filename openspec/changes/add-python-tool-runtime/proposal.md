# 新增 Python Tool 服务工程与首批通用工具

## 概述
当前项目已经完成了 Agent 主链路、Ledger 账本基础能力以及初版 Memory 提取能力，但 ReAct 要真正具备“执行任务”的活力，关键已经不在继续堆叠运行时结构，而在尽快补齐一层真正可用的 Tool 能力基座。

本次变更聚焦以下目标：

- 在仓库根目录下新增一个独立的 Python Tool 服务工程
- 该工程与 `ai-agent-station-study-app`、`ai-agent-station-study-domain` 等模块同级
- Python 侧通过 FastAPI 暴露统一 Tool 服务接口
- Java 侧通过 HTTP 调用 Python Tool 服务，而不是直接在本地进程里硬调用 Python 脚本
- 先落首批最小可用通用工具，为 ReAct 后续真正“能干活”打底

本次设计不是单纯为了“多支持一种语言”，而是为了把 Tool 层从 Java 主工程中拆出去，形成一个更灵活、更易扩展、更适合后续 Skill 复用的能力底座。

## 背景与问题
当前系统已经具备：

- ReAct / Workflow 主执行链路
- LLM 调用与 Tool 调用的 Ledger 记录能力
- 基于 Ledger 的 Memory 提取能力

但当前 Tool 层仍存在明显不足：

### 1. ReAct 已有框架，但缺少真正实用的工具集合
目前 Tool 更多承担链路验证和演示职责，还没有形成真正支撑任务完成的工具闭环。缺少：

- 外部信息获取能力
- 本地文件读写能力
- 结构化解析能力
- 统一产物沉淀能力

### 2. 工具若继续全部堆在 Java 侧，主工程会越来越重
随着工具数量上升，Java 侧会越来越容易出现：

- 职责边界混乱
- 第三方库接入成本升高
- 网页处理、文本处理、文件处理类工具开发效率偏低
- 后续 Skill 无法建立在清晰稳定的 Tool 原子层之上

### 3. 后续 Skill 开发需要一层可复用的 Tool 原子能力
后续项目会继续发展 Skill，Skill 不应该直接耦合底层技术实现，而应该编排一组稳定标准的 Tool 能力。因此当前合理顺序是：

- 先建立 Python Tool 服务工程
- 再沉淀第一批通用工具
- 最后在其上发展 Skill

## 目标
- 在仓库根目录一级子目录中新增独立 Python Tool 服务工程
- 使用 FastAPI 作为 Python Tool 服务承载方式
- 定义 Java -> FastAPI Tool 服务的统一请求协议
- 定义 FastAPI Tool 服务 -> Java 的统一响应协议
- 统一 Tool 调用上下文字段，便于后续 Ledger、Artifact、Memory 接入
- 落第一批最小可用通用工具

## 非目标
- 本次不实现完整 Skill 系统
- 本次不引入复杂分布式 Tool 平台
- 本次不一口气实现大量业务型工具
- 本次不实现复杂的权限隔离与多租户治理
- 本次不做前端 Tool 管理台

## 变更范围
本次变更包括：

- 新增根目录级 Python Tool 服务工程
- 设计 FastAPI 工具服务的目录结构
- 设计 Tool 注册、路由、请求协议、响应协议
- 定义 Tool 结果中的 `structured / artifacts / metadata` 结构
- 落首批通用工具
- 预留后续 Java 侧 Tool Client 与 Ledger Artifact 接入边界

本次不包括：

- 复杂 Skill 编排
- 全量业务工具
- 远程分布式执行框架

## 首批建议工具
本次优先落地能形成基础闭环的工具：

- `web_search`
- `web_fetch`
- `file_read`
- `file_write`
- `json_extract`
- `artifact_save`

如时间允许，可预留：

- `http_request`

## 为什么现在就做
- Ledger 与 Memory 的基础设施已经初步可用，Tool 层现在接入时机正合适
- ReAct 下一阶段的核心价值主要取决于 Tool 能力，而不是继续优化空框架
- FastAPI 方式更适合后续服务化、测试、调试与 Skill 复用

## 预期结果
完成本次变更后，项目将获得：

- 一个与 Java 主工程并列、职责清晰的 Python Tool 服务工程
- 一套 Java 可通过 HTTP 调用的标准 Tool 服务接口
- 一批真正提升 ReAct 能力的基础通用工具
- 一个可继续被 Ledger、Artifact、Memory、Skill 复用的 Tool 能力底座
