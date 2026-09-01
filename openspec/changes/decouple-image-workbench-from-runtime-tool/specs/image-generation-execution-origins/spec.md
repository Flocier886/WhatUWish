## ADDED Requirements

### Requirement: 图片生成执行具有稳定来源归属
系统 MUST 将每次图片生成记录为 `image_generation_execution` 中的一条正式业务执行，并以
`execution_source` 明确标识其入口为 `AGENT_RUNTIME` 或 `WORKBENCH`。该来源字段、执行标识、会话、请求、
模式、数量、状态、终态摘要、错误和时间 MUST 是两类入口均可读取的稳定事实。

#### Scenario: Agent Runtime 创建图片执行
- **WHEN** `image_generation_tool` 被 Agent Runtime 正式调用
- **THEN** 系统 MUST 创建 `execution_source=AGENT_RUNTIME` 的 execution，并填写与该 Tool Invocation 一对一关联的非空 `tool_invocation_id`

#### Scenario: 工作台创建图片执行
- **WHEN** 用户从图片工作台提交生成或编辑请求
- **THEN** 系统 MUST 创建 `execution_source=WORKBENCH` 的 execution，且 `tool_invocation_id` MUST 为 `NULL`，不得创建 synthetic Tool Invocation 或 Agent Run

### Requirement: Runtime Tool 关联约束在来源扩展后保持有效
系统 MUST 保留 Runtime 图片执行与 `tool_invocation_ledger` 的外键和唯一关联。数据库迁移 MUST 放宽
`tool_invocation_id` 的非空约束以允许工作台 execution，但不得删除 Runtime 的外键或允许同一 Tool Invocation
关联多条图片 execution。

#### Scenario: 迁移后读取既有 Runtime 图片执行
- **WHEN** 数据库中存在迁移前已写入的图片 execution
- **THEN** 迁移 MUST 将其标识为 `AGENT_RUNTIME`，并保持原 `tool_invocation_id`、输入关联和终态字段可读

#### Scenario: 工作台存在多条无 Tool Invocation 的执行
- **WHEN** 同一会话连续从工作台提交多次图片生成
- **THEN** 系统 MUST 允许多条 `WORKBENCH` execution 的 `tool_invocation_id` 为 `NULL`，且不得违反 Runtime Tool 唯一约束

### Requirement: 图片输入输出 Artifact 保持来源无关的权威关系
系统 MUST 继续以 `image_generation_execution_input_artifact` 保存每次图片 execution 的 reference/mask 输入及其
稳定顺序。图片输出 MUST 只作为正式 visible output Artifact 写入 `artifact_ledger` 和 Artifact Storage；
execution 表不得复制图片正文、Base64、对象存储 locator 或访问 URL。

#### Scenario: 工作台参考图与遮罩图建立有序关系
- **WHEN** 工作台提交包含参考图和遮罩图的编辑请求
- **THEN** 系统 MUST 将每个已验证输入 Artifact 以 `reference` 或 `mask` 角色和稳定顺序关联到该工作台 execution

#### Scenario: 一次执行生成多张输出图片
- **WHEN** 图片核心为同一 execution 物化多张输出图片
- **THEN** 系统 MUST 将每张图片分别登记为正式 output Artifact，并仅在 execution 中更新受控输出计数和终态摘要

### Requirement: 工作台 Artifact 使用 execution 受控访问 scope
系统 MUST 将工作台 execution ID 作为其输入与输出 Artifact 的受控访问 scope 写入既有 Artifact 账本关联字段。
该 scope MUST 不被公开描述为 Agent Runtime Run，且工作台内容访问接口/DTO MUST 使用 `executionId` 表达该身份。
Artifact 内容访问仍 MUST 复用统一的物理可用性检查、软删除降级、preview 与 download 规则。

#### Scenario: 工作台展示生成图片
- **WHEN** 工作台结果或历史包含一个可访问的 output Artifact
- **THEN** 前端 MUST 使用该 executionId 与 artifactId 请求受控预览或下载，且浏览器不得获得 storageKey、storageRef、上游 URL 或 Base64

#### Scenario: 工作台历史图片已删除或不可用
- **WHEN** 工作台 execution 关联的图片 Artifact 已软删除或其物理对象不可用
- **THEN** 历史记录 MUST 保留该图片的受控身份和执行结果，但 MUST 将预览与下载能力降级为不可用

### Requirement: Runtime 与工作台执行查询相互隔离
系统 MUST 按 `execution_source` 隔离 Runtime 与工作台执行查询。工作台历史读取 MUST 以
`WORKBENCH + sessionId + startedAt` 的稳定顺序分页，不得通过 `run_ledger`、`agentId`、Runtime Replay 或前端内存状态筛选。

#### Scenario: 同一会话同时存在 Agent 与工作台图片生成
- **WHEN** 同一 session 中既有 Agent Runtime 图片 Tool execution，也有工作台 execution
- **THEN** 工作台历史 API MUST 只返回 `WORKBENCH` execution，且 Runtime Replay MUST 不将工作台 execution 解释为 Tool 调用

#### Scenario: 工作台历史量较大
- **WHEN** 某一工作台会话包含超过单页容量的图片 execution
- **THEN** 系统 MUST 返回稳定的分页结果与总数，前端加载更多时不得一次读取或渲染该会话的全部历史
