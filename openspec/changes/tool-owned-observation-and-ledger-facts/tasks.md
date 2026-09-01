# 工具自带 Observation 协议与 Ledger 事实同源化任务

## 进度
- [x] 1. 定义统一工具结果协议并明确对象职责
- [x] 2. 收缩 `DefaultToolRunner` 责任并仅保留运行时兜底逻辑
- [x] 3. 改造核心工具，使其成功/失败都由工具自己产出 Observation
- [x] 4. 改造 ReAct / Skill / Ledger 消费链路
- [x] 5. 清理冲突的统一层 Observation / Recovery 逻辑
- [ ] 6. 补充单元测试与 Live 回归测试

## 1. 定义统一工具结果协议并明确对象职责
- [x] 新增 `ToolResultPayload` 统一结果对象
- [x] 为结果协议补齐以下字段
  - `toolResult`
  - `llmObservation`
  - `structuredOutput`
  - `ledgerFacts`
  - `artifactRefs`
  - `status / success / errorCode / errorMessage`
- [x] 调整 `ToolExecutionResult`，使其以执行记录为主、协议投影为辅
- [x] 为旧协议保留最小兼容映射

## 2. 收缩 `DefaultToolRunner` 责任并仅保留运行时兜底逻辑
- [x] 移除 Runner 对普通工具成功 Observation 的统一生产职责
- [x] 移除 Runner 对普通工具失败 Observation 的统一生产职责
- [x] 保留 `tool not found / uncaught exception / 协议非法` 等运行时兜底
- [x] 让 Runner 只负责执行、计时、归一、记录、异常兜底

## 3. 改造核心工具，使其成功/失败都由工具自己产出 Observation
- [x] 改造核心 Java 工具返回新结果协议
- [x] 改造 Python 工具响应结构，显式返回 `llmObservation`
- [x] 改造 Python 适配层直接映射新协议
- [x] 改造 `skill_execute_tool` 与 Skill 结果返回结构
- [x] 让成功、失败、部分成功都由工具自己产出 Observation

## 4. 改造 ReAct / Skill / Ledger 消费链路
- [x] ReAct 的 TOOL memory 与 `lastObservation` 改为优先消费 `llmObservation`
- [x] Skill 子空间中的 TOOL message 改为优先消费 `llmObservation`
- [x] Ledger 工具调用记录中写入
  - `llmObservation`
  - `structuredOutput`
  - `ledgerFacts`
  - `artifactRefs`
- [x] 为后续 Memory 提取保留稳定的工具事实字段

## 5. 清理冲突的统一层 Observation / Recovery 逻辑
- [x] 删除已被新协议替代的统一 Observation Summary 逻辑
- [x] 删除已被工具自带失败 Observation 替代的恢复语义主路径
- [x] 仅保留运行时基础设施级 fallback
- [x] 确保主链路职责清晰，而不是双轨并存

## 6. 测试与回归
- [x] 更新 `ToolResultPayload` / `DefaultToolRunner` 相关测试
- [x] 更新 Python 工具协议映射测试
- [x] 更新 Skill 工具 Observation 协议测试
- [x] 更新 Ledger 工具记录字段测试
- [ ] 回归 ReAct Python 工具 live 测试
- [ ] 回归 ReAct Skill live 测试
- [ ] 回归失败恢复 live 链路

## 完成标准
- [x] 每个核心工具都能在成功和失败场景中显式返回自己的 Observation
- [x] `DefaultToolRunner` 不再承担普通工具语义解释职责
- [x] ReAct 与 Skill 主链路优先消费工具自带 `llmObservation`
- [x] Ledger 能记录工具自带 Observation 与结构化事实
- [x] 旧统一层冗余逻辑已清理或降级到运行时兼容层
- [ ] Live 回归测试全部通过
