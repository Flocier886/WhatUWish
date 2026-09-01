## MODIFIED Requirements

### Requirement: 系统必须从结构化历史执行构建 session memory
系统 SHALL 在新 run 开始前，从同一 session 的历史执行结构构建 Ledger session memory，并排除当前 run 的所有事实。最终 memoryPrompt SHALL 以连续的 `Run -> LLM/ReAct Cycle -> Tool -> Artifact` 层级渲染，保持决策、动作、观察和产物引用的先后关系，不得将其拆为按字段类型平铺的主历史。

#### Scenario: 新 ReAct run 注入连续历史上下文
- **WHEN** 具有历史 run 的 session 启动新的 ReAct run
- **THEN** 系统 SHALL 将受控的连续 Ledger session memory 写入 AgentContext，使首轮模型 prompt 可读取按 Run 和 Cycle 排列的历史

#### Scenario: 当前 run 不得进入自身历史 memory
- **WHEN** 当前 run 已创建但尚未完成
- **THEN** 系统 SHALL 排除该 run 的 LLM、tool、artifact、状态和最终结论，避免模型读取自身未完成或重复的历史

#### Scenario: 历史关联缺失时不伪造 Cycle
- **WHEN** 历史工具调用无法通过持久化关联或可信推断关联到 LLM invocation
- **THEN** 系统 SHALL 将其作为明确标识的孤立历史事件渲染或受控省略，且 SHALL NOT 伪造其所属的 LLM Cycle

### Requirement: session memory 必须使用完整事实作为候选来源
系统 SHALL 优先从 LLM/tool 的完整 request/response payload 提取 session history 候选；摘要字段仅可作为历史 payload 缺失、不可解析或无效时的兼容降级。任何候选的预算压缩仅作用于 memory 投影，SHALL NOT 修改 Ledger 中已持久化的原始事实。

#### Scenario: 超过摘要长度的工具 observation
- **WHEN** tool 的完整 llmObservation 超过摘要列的长度限制
- **THEN** memory 候选 SHALL 从完整 payload 读取该 observation，再按 session memory 的字符预算生成注入文本

#### Scenario: 旧历史缺少完整 payload
- **WHEN** 历史 invocation 未保存完整事实 payload
- **THEN** 系统 MAY 使用摘要字段构建受控降级记忆，并 SHALL 在可观测信息中标识该候选不是完整事实来源

### Requirement: session memory 必须以连续执行结构保留结论、工具结果、失败和产物
系统 SHALL 在每个 Run Block 中保留可用的运行状态、最终结论或失败信息，并在其 Cycle 中保留 LLM 决策/响应、工具参数摘要、llmObservation 或错误和关联 artifact 引用。artifact 引用 SHALL 包含稳定 artifactId 或存储引用、名称和用途摘要；artifact 正文 SHALL NOT 进入 session memory。

#### Scenario: 历史工具生成可复用 artifact
- **WHEN** 历史 tool invocation 关联可见、未删除且可寻址的 artifact
- **THEN** 该 artifact SHALL 在所属 Run/Cycle 中以 artifactId 或稳定存储引用、文件名、用途摘要和按需读取线索呈现，且 SHALL NOT 包含文件正文

#### Scenario: 历史 run 失败
- **WHEN** 历史 run 或其工具调用失败且存在错误事实
- **THEN** memory SHALL 在对应 Run 或 Cycle 中保留失败原因与来源指针，帮助后续执行避免重复相同失败路径

### Requirement: memory 注入必须受字符预算和连续性控制
系统 SHALL 使用显式字符单位的配置预算控制 Ledger session memory。系统 SHALL 从最新历史 Run 向最早历史 Run 优先保留完整 Run Block；预算不足时 SHALL 淘汰较早完整 Run，而不是截断其任意字符串。最新单个 Run 超过预算时，系统 SHALL 以 Cycle 和字段语义边界逐级省略，并保留可识别的省略标记、工具观察、明确失败信息和 artifact 引用的优先级。

#### Scenario: 多个完整 Run 超过配置预算
- **WHEN** 同一 session 的连续历史 Run Block 总字符数超过配置的最大 history 字符数
- **THEN** 系统 SHALL 优先保留较新的完整 Run Block，并 SHALL NOT 修改 Ledger 中的完整原始事实

#### Scenario: 最新单个 Run 超过配置预算
- **WHEN** 最新历史 Run Block 自身超过配置的最大 history 字符数
- **THEN** 系统 SHALL 先在 Cycle 和字段边界省略低优先级内容并显式标记省略，且 SHALL NOT 对原始文本执行无语义的裸字符串截断

#### Scenario: memory 构建失败
- **WHEN** Ledger 查询、payload 解析或连续历史渲染失败
- **THEN** 系统 SHALL 记录可观测错误并继续执行 Agent 主链路，使用可用的 Ledger history 或空 memory

### Requirement: 被淘汰历史只能补充高价值 artifact 和失败索引
系统 SHALL 仅在较早 Run 已因字符预算被淘汰时，从这些被淘汰 Run 提取补充索引。补充索引 SHALL 只包含可复用 artifact 或有明确原因的失败经验，且不得与已保留 Run Block 中的来源指针、artifact 或失败记录重复；普通 LLM 文本、泛化任务推进话术和 artifact 正文 SHALL NOT 进入索引。

#### Scenario: 淘汰 Run 中存在仍可复用的 artifact
- **WHEN** 一个较早 Run 因预算未作为完整 Block 保留，但其中存在未删除且可寻址的 artifact
- **THEN** 系统 SHALL 在受控索引预算内提供该 artifact 的稳定引用、名称和用途摘要

#### Scenario: 淘汰 Run 中存在明确失败经验
- **WHEN** 一个较早 Run 因预算未作为完整 Block 保留，且 run 或工具记录包含明确错误原因
- **THEN** 系统 SHALL 在受控索引预算内保留该失败原因和来源指针，且不得将普通成功结果伪装为失败经验

### Requirement: memoryPrompt 必须隔离 Redis 早期短期记忆
系统 SHALL 将 Redis 早期短期问答与 Ledger session memory 视为不同能力。构建 AgentContext.memoryPrompt 时 SHALL 仅使用受字符预算控制的 Ledger 连续历史；Redis 的既有存储和兼容读取能力 MAY 保留，但 SHALL NOT 被加载、拼接或回退注入该 memoryPrompt。

#### Scenario: Redis 中存在历史问答但 Ledger 没有历史
- **WHEN** Redis 短期记忆存在内容而当前 session 没有可用 Ledger 历史
- **THEN** AgentContext.memoryPrompt SHALL 为空或仅包含可用 Ledger 内容，且 SHALL NOT 包含 Redis 问答

#### Scenario: Redis 与 Ledger 都有历史内容
- **WHEN** Redis 短期记忆和 Ledger session history 均存在
- **THEN** AgentContext.memoryPrompt SHALL 仅渲染 Ledger 连续历史与其补充索引，不得混入 Redis 问答

### Requirement: 本次不建立长期语义记忆库
系统 SHALL 将本能力限制在 Ledger session history 的构建、预算和注入，不得自动写入或检索跨 session 用户偏好、项目长期记忆、向量索引或 RAG 语义记忆。

#### Scenario: LLM 文本未经长期记忆治理
- **WHEN** 历史 LLM 或工具文本未经过用户确认或长期记忆治理
- **THEN** 系统 SHALL 仅将其作为当前 session history 的受控候选，不得标记为已确认的跨 session 长期事实
