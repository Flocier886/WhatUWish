## ADDED Requirements

### Requirement: 系统必须从结构化历史执行构建 session memory
系统 SHALL 在新 run 开始前，从同一 session 的历史执行结构构建 Ledger session memory，并排除当前 run 的事实。

#### Scenario: 新 ReAct run 注入历史执行上下文
- **WHEN** 具有历史 run 的 session 启动新的 ReAct run
- **THEN** 系统 SHALL 将受控的 Ledger session memory 写入 AgentContext，并使首轮模型 prompt 能读取该 memory

#### Scenario: 当前 run 不得进入自身历史 memory
- **WHEN** 当前 run 已创建但尚未完成
- **THEN** 系统 SHALL 排除该 run 的 LLM、tool、artifact 和最终状态，避免模型读取自身未完成或重复的历史

### Requirement: session memory 必须使用完整事实作为候选来源
系统 SHALL 优先从 LLM/tool 的完整 request/response payload 提取 session history 候选；摘要字段只可作为历史 payload 缺失或无效时的兼容降级。

#### Scenario: 超过预览长度的工具 observation
- **WHEN** tool 的完整 llmObservation 超过摘要列的长度限制
- **THEN** memory 候选 SHALL 从完整 payload 读取该 observation，再按 memory 预算生成注入文本

#### Scenario: 旧历史缺少完整 payload
- **WHEN** 历史 invocation 未保存完整事实 payload
- **THEN** 系统 MAY 使用摘要字段构建降级记忆，并 SHALL 在可观测信息中标识该候选不是完整事实来源

### Requirement: session memory 必须区分执行结论、工具结果、失败和产物
系统 SHALL 以来源类型保留 run 结论、LLM cycle、tool observation、失败信息和 artifact 的结构化候选，不得将所有内容混为同一种无来源文本。

#### Scenario: 历史工具生成可复用 artifact
- **WHEN** 历史 tool invocation 关联可见、未删除且可寻址的 artifact
- **THEN** memory SHALL 包含 artifactId 或稳定存储引用、文件名、用途摘要和按需读取线索，但 SHALL NOT 包含文件正文

#### Scenario: 历史 run 失败
- **WHEN** 历史 run 或其工具调用失败且存在错误事实
- **THEN** memory SHALL 在预算允许时保留失败原因与来源指针，帮助后续执行避免重复相同失败路径

### Requirement: memory 注入必须受来源分区和预算控制
系统 SHALL 将 Redis 短期问答、Ledger session memory 与当前 run 工作记忆视为不同来源，并在进入 LLM prompt 前执行去重和预算控制。

#### Scenario: prompt 超出配置预算
- **WHEN** 合并后的 memory 超出配置的条目或字符/token 预算
- **THEN** 系统 SHALL 按确定性优先级保留较新的高价值历史，并 SHALL NOT 修改 Ledger 中的完整原始事实

#### Scenario: memory 构建失败
- **WHEN** Ledger 查询、payload 解析或 Redis 短期记忆读取失败
- **THEN** 系统 SHALL 记录可观测错误并继续执行 Agent 主链路，使用其余可用 memory 或空 memory

### Requirement: 本次不建立长期语义记忆库
系统 SHALL 将本能力限制在 session 历史记忆和现有 Redis 短期记忆的组织与注入，不得自动写入跨 session 用户偏好、项目长期记忆或向量检索索引。

#### Scenario: LLM 文本未被用户确认
- **WHEN** 历史 LLM 或工具文本未经过长期记忆治理或用户确认
- **THEN** 系统 SHALL 仅将其作为 session history 候选，不得将其标记为已确认的跨 session 长期事实
