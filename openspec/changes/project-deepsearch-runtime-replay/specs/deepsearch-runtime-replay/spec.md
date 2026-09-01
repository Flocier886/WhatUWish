## ADDED Requirements

### Requirement: History Replay 投影已提交的 DeepSearch 过程事实
系统 SHALL 通过 DeepSearch 专属 Runtime Replay Projector 按 `toolInvocationId` 读取已提交的 `runtime_event_ledger` 事实，并将每一条有效事实投影为 `TOOL_PROGRESS`。该 projector MUST 重验 presentation kind、schema 和受控字段，且不得读取或暴露 Python 原始 SSE、网页正文、完整报告、完整证据、prompt、原始模型响应、token、密钥或本地绝对路径。

#### Scenario: 回放一个完整 DeepSearch 调用
- **WHEN** Run 的某个 DeepSearch 工具调用具有多个已提交的过程事实
- **THEN** History Replay MUST 为每条有效事实生成一个带相同 presentation kind/schema/data 的 `TOOL_PROGRESS`

#### Scenario: 账本 payload 不符合受控 presentation 契约
- **WHEN** 已存储的过程事实包含未知 presentation kind、未知 schema 或无效受控字段
- **THEN** Replay MUST 不暴露原始 `payload_json`，并将该 Run 标记为可能不完整或以受控详情不可用状态投影

### Requirement: History 时间线按调用语义确定性合并 Rich Progress
系统 SHALL 将同一 `toolInvocationId` 的 Rich Progress 按 `sequence_no` 升序插入相应 `TOOL_RESULT` 前，再向最终 Replay DTO 分配从 1 开始的 Run 全局 sequence。若 `occurredAt` 相同，系统 MUST 依次使用调用内 sequence 和稳定事实身份打破平局，不得使用格式化时间字符串排序。

#### Scenario: 工具调用包含多个过程阶段
- **WHEN** 一个 DeepSearch 工具调用依次保存搜索、选源、抓取和证据事实并最终产生 `TOOL_RESULT`
- **THEN** Replay MUST 依次输出这些 `TOOL_PROGRESS`，随后输出对应的 `TOOL_RESULT`

#### Scenario: 过程事实找不到对应工具终态
- **WHEN** 已提交的 DeepSearch 过程事实的 `toolInvocationId` 未出现在普通工具 Replay 中
- **THEN** Replay MUST 保留这些过程事实并标记回放可能不完整，且不得伪造工具终态或丢弃已提交事实

### Requirement: 过程 artifact 与正式 artifact 事实可关联但不重复交付
系统 SHALL 保留 `deep_search.artifact.v1` 过程事实和普通 `ARTIFACT_CREATED` 正式 artifact 事件，并以相同 `artifactId` 建立关联。Replay MUST 不创建第二套 artifact 元数据账本。

#### Scenario: DeepSearch 登记研究产物
- **WHEN** DeepSearch 的过程事实与既有 `artifact_ledger` 记录关联同一 artifact ID
- **THEN** Replay MUST 同时保留过程阶段与正式 artifact 引用，使展示层能够把它们识别为同一份产物

### Requirement: DeepSearch presentation 保持来源可追溯性
系统 SHALL 使新持久化的 DeepSearch presentation 在候选来源、选中来源、抓取结果和 evidence 之间携带受控的来源关联身份。选源、抓取与 evidence MUST 提供 `sourceId`；选源来自候选集合时 MUST 提供对应 `candidateSourceId`。

#### Scenario: 展示候选来源到证据的链路
- **WHEN** DeepSearch 成功完成搜索、选源、抓取和 evidence 校验
- **THEN** Presentation MUST 允许前端通过受控来源身份关联候选、选中、抓取和 evidence，而无需解析 URL 文本猜测关系

#### Scenario: 历史事实缺少新 provenance 字段
- **WHEN** 旧开发数据在回放时缺少可追溯候选来源字段
- **THEN** 系统 MUST 不伪造关联，不得阻断其他合法事实的回放，并 MUST 以受控的无可追溯来源状态表示该缺口
