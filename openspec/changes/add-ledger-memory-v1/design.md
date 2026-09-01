# 基于 Ledger 的 Memory V1 设计

## 1. 设计目标
本次设计要解决的不是“再做一个存储层”，而是建立一层位于 `ledger` 之上的可复用记忆提炼能力。

目标是：

- 从 Ledger 中抽取对后续执行真正有帮助的信息
- 按会话维度组织这些信息
- 以受控方式注入 Agent 主链路
- 为后续长期记忆、经验记忆、回放整理保留演进空间

Memory V1 的定位必须明确：

- `ledger` 负责记录原始结构化事实
- `memory` 负责提炼、筛选、组织和注入高价值信息

## 2. 设计原则

### 2.1 不复制 Ledger，全量事实仍归 Ledger 管
Memory 不是 Ledger 的第二份镜像，不重复保存所有运行记录。  
Memory 只保留“以后还值得再用”的内容。

### 2.2 先做 Session 级记忆，再逐步扩展长期记忆
第一版先服务于：

- 连续会话上下文
- 当前任务推进
- 重要事实复用
- 重要产物复用

不直接扩展到复杂用户画像、经验学习、跨会话知识网络。

### 2.3 记忆必须有注入预算
Memory 注入如果没有预算控制，最终一定会膨胀。  
因此 V1 必须把“注入上限”作为硬约束，而不是后补优化。

### 2.4 记忆内容必须经过筛选
只有满足“高价值、低噪声、可复用”的内容才进入 Memory 视图。

## 3. Memory V1 范围
本次 Memory V1 只做四类核心对象。

1. `SessionMemoryView`
2. `FactMemoryItem`
3. `TaskMemoryItem`
4. `ArtifactMemoryItem`

其中：

- `SessionMemoryView` 是主链路注入入口
- `FactMemoryItem / TaskMemoryItem / ArtifactMemoryItem` 是组织 Memory 内容的结构化单元

## 4. 数据来源设计
Memory V1 的数据来源全部来自现有 Ledger。

### 4.1 session_ledger
用于提取：

- 会话主题线索
- 最近请求
- 最近摘要
- 会话状态
- 活跃时间

### 4.2 run_ledger
用于提取：

- 本次 run 的目标
- 执行结果
- 成功/失败状态
- 结果摘要
- 错误原因

### 4.3 llm_invocation_ledger
用于提取：

- 已形成的关键判断
- 被最终采纳的总结性结论
- 对后续仍有价值的文本摘要

不默认提取：

- 全量 prompt
- 全量 response
- 全量中间思维链

### 4.4 tool_invocation_ledger
用于提取：

- 关键工具调用
- 工具输出中的稳定事实
- 值得复用的 observation
- 失败模式与关键外部观测

不默认提取：

- 大体量原始 payload
- 调试性中间字段

### 4.5 artifact_ledger
用于提取：

- 重要产物名称
- 产物类型
- 来源 run/tool
- 路径或存储引用
- 用途摘要

## 5. 结构模型设计

### 5.1 SessionMemoryView
表示某个 `sessionId` 当前可供主链路使用的记忆视图。

建议字段：

- `sessionId`
- `currentRunId`
- `sessionSummary`
- `recentRunSummaries`
- `factMemories`
- `taskMemories`
- `artifactMemories`
- `injectionText`
- `estimatedTokens`

职责：

- 聚合同 session 下的关键历史
- 生成最终可注入 prompt 的记忆文本
- 记录本次注入预算估算结果

### 5.2 FactMemoryItem
表示“高价值事实记忆”。

建议字段：

- `memoryId`
- `sessionId`
- `sourceType`
- `sourceId`
- `factType`
- `factSummary`
- `evidenceSummary`
- `confidence`
- `confirmedByUser`
- `createdAt`

适合存的内容：

- 用户明确确认过的设计规则
- 工具或数据库确认过的事实
- 跨 run 仍然成立的系统约束

### 5.3 TaskMemoryItem
表示“任务推进记忆”。

建议字段：

- `memoryId`
- `sessionId`
- `runId`
- `taskType`
- `taskSummary`
- `progressStatus`
- `nextAction`
- `blockingIssue`
- `createdAt`

适合存的内容：

- 当前模块开发到哪一步
- 下一步打算做什么
- 哪些事项已经决定但还没实现
- 当前阻塞点是什么

### 5.4 ArtifactMemoryItem
表示“重要产物记忆”。

建议字段：

- `memoryId`
- `sessionId`
- `runId`
- `artifactId`
- `artifactType`
- `artifactName`
- `storageRef`
- `usageSummary`
- `sourceToolName`
- `createdAt`

适合存的内容：

- 文档
- 报告
- 代码产物
- 配置文件
- SQL
- 测试类

## 6. 提取规则设计
Memory V1 的重点不在“能提多少”，而在“筛得准不准”。

### 6.1 进入 Memory 的条件
建议满足以下至少一类条件：

- 被用户明确确认过
- 被外部工具或数据库结果验证过
- 对后续执行有明确帮助
- 能跨 run 复用
- 明显属于当前任务推进状态
- 属于重要产物索引

### 6.2 不进入 Memory 的内容
- 每一次 LLM 的完整中间输出
- 大段调试日志
- 临时性失败信息但无复用价值
- 已被新结论覆盖的旧结论
- 超大文本原文

### 6.3 去重与覆盖
V1 建议采用轻量规则：

- 同类事实摘要完全一致时去重
- 同一任务状态若出现更新，以最近 run 为准
- 同一产物若重复出现，以最新索引记录为准

## 7. 注入文本组织设计
Memory 最终仍要服务 LLM，因此需要组织成稳定、紧凑、可控的文本。

建议结构：

```text
【会话历史摘要】
...

【已确认的重要事实】
- ...

【当前任务推进】
- ...

【可复用的重要产物】
- ...
```

这个结构要满足两点：

- 模型容易理解
- 后续可以灵活裁剪

## 8. 注入上限控制设计
这是本次设计中的硬约束。

### 8.1 控制维度
至少同时控制以下三层：

1. 会话历史条目数上限
2. 每类记忆项数量上限
3. 最终注入文本总预算上限

### 8.2 建议默认上限
建议首期默认值：

- 最近 run 摘要最多 `3-5` 条
- 事实记忆最多 `5-8` 条
- 任务记忆最多 `3-5` 条
- 产物记忆最多 `3-5` 条
- 注入文本总预算控制在约 `1500-2500` 中文字符，或等价 token 预算

### 8.3 裁剪顺序
当超预算时，建议按以下顺序裁剪：

1. 先裁旧的 run 摘要
2. 再裁低优先级产物记忆
3. 再裁低置信度事实记忆
4. 最后保留当前任务推进与最新关键事实

也就是说：

- 当前任务推进信息优先级最高
- 已确认的重要事实次高
- 产物索引次之
- 最旧历史最先裁掉

### 8.4 Token 预算控制
建议增加一个独立的 `MemoryInjectionBudgetPolicy` 或类似策略对象，负责：

- 粗估注入内容 token/字符数
- 决定裁剪顺序
- 输出最终注入文本

不要把预算控制散落在各个调用方里。

## 9. 主链路接入设计

### 9.1 接入时机
建议和隔壁 master 项目一样，先采用“执行前统一注入”的方式。

即：

- 请求进入执行策略
- 根据 `sessionId` 与当前 `runId/requestId` 构建 `SessionMemoryView`
- 生成记忆注入文本
- 写入当前请求上下文
- 后续 runtime 在 prompt 组装时使用

### 9.2 接入位置
重点检查并接入：

- ReAct 执行策略
- Workflow / Flow 执行策略
- 其他会统一组织 AgentRequest 的主入口

### 9.3 主链路最小调用路径

```text
execute strategy
  -> MemoryQueryService / MemoryFacade
  -> LedgerFactExtractor
  -> SessionMemoryAssembler
  -> MemoryInjectionBudgetPolicy
  -> request.memoryContext / prompt append
```

## 10. 服务划分建议

### 10.1 MemoryQueryService / MemoryFacade
职责：

- 对外提供构建 Memory 视图与注入文本的统一入口

### 10.2 LedgerMemoryExtractor
职责：

- 从各类 Ledger 中抽取候选信息

### 10.3 SessionMemoryAssembler
职责：

- 把候选信息组装成 `SessionMemoryView`

### 10.4 MemoryInjectionBudgetPolicy
职责：

- 负责预算控制与裁剪

这种拆分可以保证后面扩展长期记忆时，不需要推翻 V1。

## 11. 存储策略建议
Memory V1 首期不强制单独落库，建议分两步考虑：

### 11.1 V1 首期
允许 Memory 作为“查询时动态投影”存在：

- 从 Ledger 读取
- 当次组装
- 当次注入

优点：

- 实现快
- 边界清晰
- 不会过早引入第二套持久化负担

### 11.2 后续增强
当确认 Memory 规则稳定后，再独立增加：

- Memory snapshot
- Fact memory table
- Task memory table
- Artifact memory index table

## 12. 日志与可观测性
建议增加 Memory 板块开发期日志，但保持克制。

建议记录：

- 当前 session 构建了多少条候选记忆
- 裁剪前后条目数
- 最终注入预算估算
- 实际注入了哪些类别

不建议记录：

- 全量记忆正文
- 敏感大文本内容

## 13. 测试设计
至少覆盖以下测试：

### 13.1 提取测试
- 能从 ledger 中正确提取 run / fact / task / artifact 候选

### 13.2 裁剪测试
- 超预算时按预期优先级裁剪
- 不超预算时完整输出

### 13.3 注入测试
- ReAct 主链路能拿到 memory 注入文本
- Workflow 主链路能拿到 memory 注入文本

### 13.4 边界测试
- 空 session
- 只有历史没有产物
- 只有产物没有事实
- 历史超长
- 重复事实覆盖

## 14. 当前阶段刻意不做的复杂点
- 不做用户长期偏好自动学习
- 不做跨 session 的长期记忆召回
- 不做向量化检索
- 不做复杂经验记忆策略
- 不做多级遗忘与冷热治理

## 15. 设计结论
Memory V1 最合适的落地方向，是：

- 以 Ledger 为唯一事实源
- 先聚焦 Session 级历史、重要事实、任务推进、重要产物
- 用统一预算策略控制注入规模
- 通过执行前注入接入主链路

这样做的好处是：

- 足够轻
- 足够实用
- 边界清晰
- 后续可以自然扩展为更完整的 Memory 系统
