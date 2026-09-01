# ReAct 决策治理与 Ledger 步级记录完整性任务

## 进度
- [ ] 1. 修正 Live 测试中的不合理路径断言
- [ ] 2. 修复 `react_tool_ask` / LLM 账本记录幂等键
- [ ] 3. 为 ReAct 增加决策治理摘要与最近尝试分析
- [ ] 4. 增加重复调用抑制与完成态治理
- [ ] 5. 补充单元测试与 Live 回归验证

## 1. 修正 Live 测试中的不合理路径断言
- [ ] 调整 `ReActPythonToolFlowLiveTest` 中对“保存动作”的断言
- [ ] 将“必须出现 `artifact_save`”改为“完成了保存目标”
- [ ] 保留对关键链路行为的断言
  - [ ] 至少发生了有效工具调用
  - [ ] 关键失败恢复信息被消费
  - [ ] 最终回答与必要产物存在

## 2. 修复 `react_tool_ask` / LLM 账本记录幂等键
- [ ] 审视当前 `LedgerRecordingService.recordLlmCall(...)` 的幂等键组成
- [ ] 为单次 LLM / tool ask 调用补充更细粒度的唯一标识
  - [ ] 优先引入 `llmCallId`
  - [ ] 至少保证同一 `runId + scene + step` 下多次真实调用不会互相折叠
- [ ] 补充对应账本字段或 `ext` 信息，便于后续 Replay / Memory 分析
- [ ] 增加回归测试，覆盖 `react_tool_ask` 多次记录场景

## 3. 为 ReAct 增加决策治理摘要与最近尝试分析
- [ ] 在 ReAct 主链路中新增最近若干步工具尝试摘要分析
- [ ] 提取通用治理信号
  - [ ] 最近一步是否失败
  - [ ] 最近一步是否部分成功
  - [ ] 最近两步是否重复调用
  - [ ] 最近几步是否没有新增有效进展
- [ ] 生成结构化的决策治理摘要，而不是写死工具名分支
- [ ] 将治理摘要注入 ask-tool prompt

## 4. 增加重复调用抑制与完成态治理
- [ ] 在 ReAct 决策层增加重复调用风险提示
- [ ] 当连续重复且无新增结果时，引导模型切换策略
- [ ] 在任务已满足时增加完成态提示
- [ ] 优化“已完成但继续调用工具直到 `max_step_reached`”的问题
- [ ] 保持与当前 Prompt 去重治理兼容，避免新增 prompt 污染

## 5. 补充测试与回归验证
- [ ] 增加决策治理摘要单元测试
- [ ] 增加重复调用识别测试
- [ ] 增加完成态识别测试
- [ ] 增加 `recordLlmCall(...)` 幂等键单元测试
- [ ] 回归 `ReActPythonToolFlowLiveTest`
  - [ ] `shouldRunReactFlowAndCallPythonWorkspaceTools`
  - [ ] `shouldRecoverAfterMissingFileReadAndFinishTask`
  - [ ] `shouldRecoverAfterEmptySearchResultAndContinueTask`

## 完成标准
- [ ] Live 测试不再因语义等价路径而误报失败
- [ ] `react_tool_ask` / LLM 每一步真实调用都能进入 Ledger
- [ ] ReAct 在失败恢复与重复调用场景下表现更稳定
- [ ] 已完成任务时更容易正确 Stop，而不是被 `maxStep` 打断
- [ ] 新治理逻辑没有把工具特定语义重新塞回全局共享运行时
