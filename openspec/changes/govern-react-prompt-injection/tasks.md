# ReAct Prompt 注入治理任务

## 进度
- [x] 1. 梳理并重定义 ReAct prompt 中各类上下文字段职责
- [x] 2. 治理首轮与后续轮次的 prompt 变量注入方式
- [x] 3. 收敛 `memoryPrompt`、`memory`、`lastThought`、`lastObservation` 的重复注入
- [x] 4. 补充针对 prompt 结构与上下文重复的单元测试
- [ ] 5. 补充真实 live 链路下的回归验证

## 1. 上下文字段职责
- [x] `task` 只承载当前 run 的任务目标，不再通过初始化自动写入 USER memory
- [x] `memoryPrompt` 只承载会话级记忆注入
- [x] `memory` 只承载当前 run 的工作记忆展开
- [x] `lastObservation` 只承载上一轮关键观察摘要
- [x] `lastThought` 仅在后续轮次显式注入，不再与尾部 assistant memory 双写

## 2. Prompt 注入入口治理
- [x] 首轮 prompt 仅注入任务、会话记忆、工具清单和裁剪后的工作记忆
- [x] 后续轮次 prompt 显式注入 `last_thought` 与 `last_observation`
- [x] 取消 `memory_prompt` 的运行时隐式兜底拼接
- [x] 将旧版缺失 `{{memory_prompt}}` 的模板统一收口到规范模板
- [x] 不再把 raw memory 作为 `toolAsk` 消息数组再次注入模型

## 3. 重复注入治理
- [x] 去掉 `task / query / USER memory` 的等价重复写入
- [x] 去掉 `lastThought / 尾部 assistant memory` 的重复注入
- [x] 去掉 `lastObservation / 尾部 tool memory` 的重复注入
- [x] 为 prompt memory 增加基础裁剪规则
- [x] 保持现有 `preferredObservationText` 注入能力不被破坏

## 4. 测试验证
- [x] 增加旧模板自动规范化测试
- [x] 增加首轮 prompt 注入与单通道消息测试
- [x] 增加后续轮次 prompt 去重测试
- [x] 编译验证 `ai-agent-station-study-app` 及依赖模块通过
- [x] 通过 JUnitCore 实际执行 `ReActAgentPromptGovernanceTest`

## 5. 后续回归
- [ ] 回归验证现有 recovery observation 的 live 链路行为
- [ ] 回归验证 ReAct Python 工具 live 测试
- [ ] 回归验证 Skill live 测试
- [ ] 结合真实日志再观察 prompt 可读性是否达到预期

## 完成标准
- [x] ReAct prompt 注入职责清晰，不再把不同层次上下文混作一团
- [x] `memoryPrompt` 具备明确入口，不再依赖运行时隐式拼接
- [x] `memory` 与 `last*` 的重复注入显著下降
- [x] 相关治理逻辑具备单元测试保护
- [ ] live 链路回归验证完成
