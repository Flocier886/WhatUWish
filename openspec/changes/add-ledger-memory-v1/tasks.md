# 增加基于 Ledger 的 Memory V1 任务拆解

## 进度
- [x] 1. 定义 Memory V1 的领域模型与服务边界
- [x] 2. 建立从 Ledger 提取记忆候选信息的能力
- [x] 3. 组装 Session 级记忆视图并生成注入文本
- [x] 4. 增加记忆注入上限控制策略
- [ ] 5. 接入主执行链路并补齐测试与日志

## 1. 定义 Memory V1 的领域模型与服务边界
- [x] 新增 `SessionMemoryView`
- [x] 新增 `FactMemoryItem`
- [x] 新增 `TaskMemoryItem`
- [x] 新增 `ArtifactMemoryItem`
- [x] 新增 Memory 统一入口服务接口，如 `MemoryFacade` 或 `MemoryQueryService`
- [x] 明确 Ledger 与 Memory 的职责边界并补充必要中文注释

## 2. 建立从 Ledger 提取记忆候选信息的能力
- [x] 新增 Ledger 到 Memory 的候选提取服务
- [x] 从 `session_ledger` 提取会话摘要线索
- [x] 从 `run_ledger` 提取最近 run 的目标、状态和结果摘要
- [x] 从 `llm_invocation_ledger` 提取高价值结论候选
- [x] 从 `tool_invocation_ledger` 提取可复用 observation 与稳定事实候选
- [x] 从 `artifact_ledger` 提取重要产物索引候选
- [x] 加入基础去重与覆盖规则

## 3. 组装 Session 级记忆视图并生成注入文本
- [x] 新增 `SessionMemoryAssembler` 或等价组装服务
- [x] 组装会话历史摘要
- [x] 组装重要事实记忆
- [x] 组装任务推进记忆
- [x] 组装重要产物记忆
- [x] 生成统一的记忆注入文本格式
- [x] 确保空数据场景下可安全返回空记忆

## 4. 增加记忆注入上限控制策略
- [x] 新增独立的注入预算策略对象，如 `MemoryInjectionBudgetPolicy`
- [x] 配置最近 run 摘要数量上限
- [x] 配置事实记忆数量上限
- [x] 配置任务记忆数量上限
- [x] 配置产物记忆数量上限
- [x] 配置整体 token/字符预算上限
- [x] 实现超预算时的裁剪顺序
- [x] 验证当前任务推进和关键事实在裁剪后优先保留

## 5. 接入主执行链路并补齐测试与日志
- [x] 在 ReAct 主链路执行前注入 Memory
- [x] 在 Workflow/Flow 主链路执行前注入 Memory
- [x] 确认 `sessionId`、`runId`、`requestId` 能稳定参与 Memory 构建
- [x] 增加开发期 Memory 构建日志与预算日志
- [x] 补充 Memory 提取单测
- [x] 补充预算裁剪单测
- [ ] 补充主链路注入测试
- [ ] 补充空会话、超长历史、重复事实等边界测试

## 当前阶段刻意不做
- [ ] 不实现独立的 Memory 持久化表
- [ ] 不实现复杂长期用户画像记忆
- [ ] 不实现跨 Session 的语义记忆检索
- [ ] 不实现向量库接入
- [ ] 不实现完整 Replay 前端或聚合接口

## 完成标准
- [ ] 能基于 Ledger 构建 Session 级 Memory 视图
- [ ] 能提取重要事实、任务推进和重要产物
- [ ] 主链路可稳定拿到记忆注入文本
- [ ] 记忆注入总量有明确且有效的预算控制
- [ ] 测试覆盖核心提取、裁剪、注入与边界场景
