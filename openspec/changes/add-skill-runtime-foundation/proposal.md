# 搭建 Skill Runtime 基础板块

## 概述
当前项目已经具备：

- Agent 主链路
- Ledger 事实记录
- Memory 基础提取与注入
- Python 工具运行时
- ReAct 多工具串联能力

接下来最值得建设的，不再是继续零散增加单个工具，而是搭建一层位于 `tool` 之上的 `skill` 能力板块。

本次变更的目标不是直接把 skill 做成一个庞大的脚本平台，而是先把 skill 作为系统级能力的基础骨架搭起来，使其后续可以自然承接：

- 复合能力编排
- 业务技能沉淀
- 脚本型 skill
- 与 ledger / memory / replay 的统一联动

## 背景与问题
当前系统中的工具能力已经能完成较真实的工作区操作，但仍然存在明显缺口：

### 1. 只有原子工具，没有复合能力单元
当前已有：

- `directory_list`
- `file_search`
- `file_read`
- `file_write`
- `artifact_save`
- `artifact_read`

这些都属于原子工具。  
它们能被调用，但系统还缺少“围绕某类任务目标组织工具、约束输入输出、保留执行语义”的能力层。

### 2. 如果没有 skill，后续业务能力会越来越碎
后续无论是：

- 代码分析
- 日志定位
- 产物整理
- 业务流程执行
- 会话记忆整理

本质都不是一个单工具动作，而是一段带目标、带边界、带输出要求的复合能力。  
如果不引入 skill，这些能力最终会散落在 prompt、workflow 和工具清单里，结构会越来越割裂。

### 3. skill 不应该独立于主链路之外
如果 skill 不接入现有 `tool / ledger / memory / artifact` 主体系，而是另起一条平行执行链路，会带来：

- 账本记录分裂
- 记忆提取分裂
- Replay 回放分裂
- ReAct / Workflow 能力选择模型分裂

因此 skill 从一开始就应该被设计为：

- 被注册与发现
- 被主链路调用
- 被账本记录
- 被记忆体系消费

## 目标
- 建立 skill 的基础领域模型与注册机制
- 建立 skill 目录、元数据、提示模板、脚本等统一组织结构
- 让 skill 作为高阶能力通过 tool 形式进入主链路
- 为后续脚本型 skill、业务型 skill 和多 skill 编排预留稳定边界
- 为 ledger / memory / replay 保留 skill 执行语义与结果挂接点

## 非目标
- 本次不直接实现完整脚本沙箱平台
- 本次不实现复杂多 skill 自动路由与规划器
- 本次不实现 skill 前端管理界面
- 本次不一次性做满所有业务 skill
- 本次不强制进入隔壁项目那种完整路线 B 终态

## 变更范围
本次变更包括：

- Skill 目录结构与元数据模型设计
- Skill Registry / Parser / PathGuard 等基础运行时
- Skill Runtime Options
- `skill_tool` 与 `skill_execute_tool` 两类主链路入口工具设计
- Skill 执行上下文与结果对象设计
- Skill 与 tool / ledger / memory / artifact 的接入边界设计
- 技术任务拆解与实施顺序规划

本次不包括：

- 全量 skill 脚本执行平台实现
- Python 侧完整 `script_runner_tool` 落地
- 完整 skill marketplace 或 skill 管理后台

## 为什么现在做
当前项目已经进入一个关键节点：

- 再继续只增加原子工具，收益会递减
- Memory 与 Ledger 已经具备承接 skill 的基础能力
- Python 工具运行时已经能支撑 skill 第一阶段的内部复用

现在引入 skill，能把后续工具、业务和能力沉淀都放到一个更优雅的结构里，而不是继续堆积零散能力。

## 预期结果
完成本次变更后，项目将得到：

- 一套完整、清晰的 skill 基础骨架
- skill 作为高阶 tool 接入主链路的统一模式
- 为后续脚本 skill、业务 skill、memory / replay 联动打下稳定基础
- 一条从“工具系统”走向“能力系统”的自然演进路径
