# ReAct 工具恢复语义与 Observation 标准化任务

## 进度
- [x] 1. 明确恢复语义约定与 Observation 生成规则
- [x] 2. 在 ToolRunner 层实现统一归一与恢复友好摘要
- [x] 3. 调整主链路与 Skill 子空间写入 TOOL message 的取值逻辑
- [x] 4. 为关键工具来源补齐必要的恢复语义映射
- [x] 5. 补充测试并验证恢复效果

## 1. 明确恢复语义约定与 Observation 生成规则
- [x] 明确第一阶段目标是“恢复输入标准化”，而不是上下文压缩
- [x] 约定 `ToolExecutionResult` 本次稳定使用的恢复语义键
- [x] 约定 `success / failure / partial_success` 的最小语义边界
- [x] 明确第一阶段支持的 `failureType` 集合
- [x] 明确 Observation 摘要的生成优先级与文本风格

## 2. 在 ToolRunner 层实现统一归一与恢复友好摘要
- [x] 以 `DefaultToolRunner` 作为核心改造入口
- [x] 增强不同 payload 的归一逻辑
- [x] 在统一结果中补齐以下字段：
- [x] `resultKind`
- [x] `failureType`
- [x] `retryable`
- [x] `target`
- [x] `recoverHint`
- [x] `observationSummary`
- [x] 保留 `rawPayload / outputData` 作为技术明细出口
- [x] 保证异常分支也会生成可用的恢复友好结果

## 3. 调整主链路与 Skill 子空间写入 TOOL message 的取值逻辑
- [x] 主链路写入 TOOL message 时优先使用标准化 observation
- [x] SkillExecutor 子空间写入 TOOL message 时优先使用标准化 observation
- [x] 保持旧字段兼容，避免在第一步引入大范围行为回退
- [x] 确保 skill 子空间与主链路使用同一套 observation 取值原则

## 4. 为关键工具来源补齐必要的恢复语义映射
- [x] 优先覆盖 `file_read`
- [x] 优先覆盖 `directory_list`
- [x] 优先覆盖 `file_search`
- [x] 优先覆盖 `artifact_read`
- [x] 优先覆盖 `artifact_save`
- [x] 优先覆盖 `skill_execute_tool`
- [x] 明确 Python tool payload 与 `SkillExecutionResult` 的映射策略
- [x] 对暂未细化的工具提供 `unknown` 保底策略

## 5. 补充测试并验证恢复效果
- [x] 补充 `DefaultToolRunner` 归一结果测试
- [x] 补充 `failureType / recoverHint / observationSummary` 的单元测试
- [x] 补充主链路/共享结果层 observation 注入验证
- [x] 补充 skill 子空间 observation 注入测试
- [x] 补充 ledger 中恢复语义落库验证
- [x] 验证“读取不存在文件后生成更适合恢复的 observation”行为

## 完成标准
- [x] 工具执行结果具备统一恢复语义出口
- [x] 主链路与 skill 子空间都优先消费恢复友好 observation
- [x] Ledger 保留关键恢复语义元信息
- [x] 关键文件类工具与 `skill_execute_tool` 形成可用的恢复输入风格
- [x] 为下一阶段 run 内上下文治理留下直接可复用的基础

## 备注
- 本次只做第一步，不扩展到完整 run 内上下文压缩
- 本次不落地脚本型 skill 执行器
- 第二步将在本次生成的高质量 Observation 基础上继续推进
