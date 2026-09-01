# 工具自带 Observation 协议并增强 Ledger 事实记录

## 概述
当前项目已经完成了 ReAct 主链路、Python 工具接入、Skill 子空间、Ledger 基础记录、Session 级 Memory 注入等关键能力建设。上一阶段又围绕工具调用失败恢复、Prompt 注入去重做了两轮治理，使系统已经具备“能跑、能恢复、能记录”的基础形态。

但当前工具结果协议仍然存在一个明显的架构特征：  
**Observation 主要由统一层在工具执行后进行归一和补写，而不是由每个工具自己定义成功/失败时应如何被主智能体理解。**

这会导致：

- `DefaultToolRunner` 逐渐承担过多工具语义职责
- 工具成功结果和失败结果的主智能体可读质量上限偏低
- Ledger 记录到的工具事实更多偏向“执行记录”，而不是“工具自己声明的结构化结果”
- Memory、Replay、后续更复杂 Agent 链路难以直接复用高质量工具事实

本次变更的目标，是将当前“统一层补 Observation”的模式，升级为更接近隔壁 master 项目的设计思想：

- 每个工具无论成功还是失败，都显式产出自己的 Observation
- 工具同时产出结构化结果与 Ledger 可落库事实
- `DefaultToolRunner` 降级为执行、归一、记录、异常兜底层
- ReAct、Skill、Ledger、Memory 后续都优先消费工具自带的高质量结果协议

## 当前问题
### 1. Observation 责任集中在统一层
当前工具执行结果会先被 `DefaultToolRunner` 归一，再通过恢复策略注册表补齐：

- `resultKind`
- `failureType`
- `retryable`
- `recoverHint`
- `observationSummary`

这种模式适合早期快速收口，但随着工具数量增长，全局层会越来越“懂具体工具”，工具自身却没有对结果表达方式承担足够责任。

### 2. 成功与失败结果都缺少工具自带语义
现在的工具结果更多是：

- 原始输出文本
- 原始异常文本
- 统一层根据规则生成的一段 Observation

而不是像隔壁那样由工具自己明确产出：

- `toolResult`
- `llmObservation`
- `structuredOutput`
- 失败时的专属 Observation

这会直接限制主智能体下一轮推理质量。

### 3. Ledger 记录与工具真实结果表达没有完全同源
当前 Ledger 虽然已经能记录工具调用事实，但记录来源仍然偏向统一归一结果，尚未形成：

- 工具执行结果协议
  -> 主智能体 Observation
  -> Ledger Facts
  -> Artifact Refs
  -> Memory 后续提取来源

这一套“同源多视图”机制。

### 4. 后续 Memory / Replay / Skill 复用会受限
未来项目还会继续推进：

- Session / 长记忆提取
- 会话回放
- 更复杂的 Skill / Tool 编排
- 更高级的 ReAct / PlanExecute 链路

如果工具结果协议始终停留在统一层补写 Observation 的阶段，那么后续所有上层能力都只能消费“二次加工字符串”，而不是稳定的工具事实协议。

## 目标
- 为工具执行建立显式的“工具自带结果协议”
- 让每个工具同时产出成功/失败 Observation，而不是依赖统一层总结
- 建立清晰分层：
  - 原始结果
  - 主智能体 Observation
  - 结构化输出
  - Ledger 事实
- 降低 `DefaultToolRunner` 的工具语义责任，保留其运行时编排职责
- 让 ReAct / Skill / Ledger / Memory 后续都能基于统一结果协议演进
- 清理当前已经与新职责冲突的统一层冗余逻辑，避免双轨并存

## 非目标
- 本次不追求一次性重写所有工具实现细节到最终形态
- 本次不引入完整的 Replay Projector 大体系
- 本次不立即改造所有未来工具，只先把当前核心工具协议和主链路跑通
- 本次不重做 Plan / Execute 等尚未进入主线的高级 Agent
- 本次不直接实现全部 Memory 提取策略，只为其提供更干净的 Ledger 输入

## 变更范围
本次变更包括：

- 引入统一但“由工具产出”的结果载体协议
- 改造 Java 工具、Python 工具、Skill 工具的结果返回方式
- 重构 `DefaultToolRunner`，移除其对普通工具语义的统一 Observation 生产职责
- 保留仅限基础异常场景的运行时兜底失败结果
- 调整 ReAct / Skill 主链路对 TOOL message 和 `lastObservation` 的消费方式
- 将工具自带 Observation、结构化输出、Ledger Facts 落入 Ledger 记录
- 让未来 Memory 提取可以优先使用 Ledger 中的工具结构化事实
- 移除与新职责冲突的统一恢复语义冗余逻辑

## 为什么现在做
当前阶段是做这件事的最佳时机，因为：

- ReAct Prompt 注入层已经完成第一轮治理，消费端变得更干净
- Python 工具与 Skill 基础设施已经成型，具备改协议的条件
- Ledger 已经成为项目后续 Memory / Replay 的事实来源，值得尽早规范输入层
- 如果继续扩展工具种类而不先收束结果协议，后续全局层会越来越臃肿

现在推进这次改造，可以让项目从“能跑的工具链路”进一步演进为“高质量工具事实系统”，这与项目一开始希望构建的结构化事实底座目标高度一致。
