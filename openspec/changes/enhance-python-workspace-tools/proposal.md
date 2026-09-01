# 增强 Python 工作区工具并标准化输出

## 概述
当前项目已经完成了 Python Tool Runtime 的基础打通，ReAct 主链路也已经能够真实调用 `file_read`、`artifact_save` 等工具，形成最小可用闭环。但从“能调用”走向“能稳定承担工作任务”，还缺少一层更完整的工作区能力，以及更标准、更适合后续 Ledger / Memory / Skill 消费的 Python 输出结构。

本次变更聚焦以下目标：
- 在 Python 工具层补齐三类关键工作区工具：
  - `directory_list`
  - `file_search`
  - `artifact_read`
- 同步 Java 侧工具配置，让 ReAct 默认可以使用这些真实存在的 Python 工具
- 进一步标准化 Python 侧工具输出，使其更适合：
  - ReAct observation 消费
  - Ledger 结构化留痕
  - 后续 Memory 提取
  - 后续 Skill 复用
- 强化 Python 工具层的可维护性与可读性，避免把 Python 视为“简单脚本补充层”

## 背景与问题
当前 Python 工具层已经有：
- `web_search`
- `web_fetch`
- `file_read`
- `file_write`
- `json_extract`
- `artifact_save`

它们已经足够支撑最小主链路联调，但仍有以下短板：

### 1. 缺少工作区探索能力
当前 ReAct 可以“读指定文件”，但还不能：
- 先看某个目录里有什么
- 再按关键词搜索项目文件
- 再根据搜索结果决定读哪个文件

这意味着 Agent 仍然偏依赖人工给出精确路径，缺乏真正的项目内探索能力。

### 2. 缺少产物回读能力
当前 `artifact_save` 可以保存产物，但缺少对应的 `artifact_read`。  
这会导致：
- 已保存产物无法在后续轮次中再次利用
- 产物更像“一次性副作用”，而不是“可复用事实”
- 后续 Skill / Memory / Replay 在产物消费上不够完整

### 3. Python 输出结构仍可进一步标准化
虽然当前已经完成了“给 LLM 的 observation”与“完整结果”的初步拆分，但 Python 工具侧仍需要进一步明确：
- 哪些字段是稳定契约
- 哪些字段是结构化输出
- 哪些字段是可被 Ledger / Memory 后续消费的事实

否则后续继续扩展工具时，容易出现输出结构逐渐发散的问题。

### 4. Java 默认工具配置需要与 Python 实现同步演进
随着 Python 工具增多，Java 侧 `application-dev.yml / application-test.yml` 中的工具清单、参数 schema、默认启用集合都需要同步更新，避免再次出现：
- Java 暴露了 Python 并不存在的工具
- Python 有真实工具，但 Java 没有纳入默认工具集

## 目标
- 新增 `directory_list` 工具，用于查看工作区目录结构
- 新增 `file_search` 工具，用于按关键词搜索工作区文件内容
- 新增 `artifact_read` 工具，用于读取已保存产物内容与元信息
- 统一 Python 工具输出约束：
  - 结果文本
  - observation 文本
  - structured 输出
  - artifacts 引用
  - metadata 元数据
- 同步 Java 工具配置与测试，使 Java / Python 侧工具集合保持一致
- 补充多工具串联测试场景，验证：
  - 目录查看 -> 文件搜索 -> 文件读取
  - 文件读取 -> 摘要保存 -> 产物回读

## 非目标
- 本次不实现完整 Skill 系统
- 本次不引入复杂 MCP 工具生态扩展
- 本次不实现复杂权限隔离、多租户、远程执行平台
- 本次不一口气新增大量公网检索类工具
- 本次不做复杂前端工具管理界面

## 变更范围
本次变更包括：
- Python 工具新增：
  - `directory_list`
  - `file_search`
  - `artifact_read`
- Python 工具运行时标准化输出整理
- Java 工具配置同步更新
- Java 侧运行时 / live test 同步验证新工具可用
- README / 示例补充

本次不包括：
- Skill 编排器实现
- 高复杂度 Rich Tool 全量 typed output 体系
- 外部搜索服务全面接入

## 为什么现在做
当前项目已经完成：
- Ledger 基础板块
- Memory v1
- Python Tool Runtime
- ReAct 最小工具闭环

下一阶段最应该提升的，不再是单纯“继续加记录”，而是让 Agent 真正具备在项目工作区内连续完成任务的原子能力。工作区探索、搜索、读取、保存、回读，是 Skill 与业务能力落地前最值得补齐的一组基础工具。

## 预期结果
完成本次变更后，项目将获得：
- 一组更完整的 Python 工作区工具原子能力
- 更标准的 Python Tool 输出契约
- 与 Python 工具实现同步的 Java 配置与默认工具集
- 更适合后续 Skill / Memory / Replay 使用的工具事实结构
- 支撑“先找 -> 再读 -> 再处理 -> 再保存 -> 再回读”的连续任务能力
