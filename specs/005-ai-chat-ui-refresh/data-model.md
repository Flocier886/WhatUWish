# Data Model: AI Chat UI Refresh

本次不新增后端数据模型。这里记录的是前端展示模型与现有 runtime 数据之间的映射边界。

## UI Shell

**Purpose**: 页面顶层视觉容器，承载侧栏、主对话工作区和移动端导航。

**Fields / State**:

- `collapsed`: 侧栏是否收起。
- `mobileNavOpen`: 移动端会话导航是否打开。
- `activeSessionId`: 当前会话 ID，来自 runtime console state。
- `activeSessionTitle`: 当前会话标题，来自 `SessionSummary.title`。

**Validation Rules**:

- 收起侧栏时，主区域不能丢失当前会话上下文。
- 移动端导航打开时，应具备可关闭入口。

## Session Navigation

**Purpose**: 展示会话历史、新建入口、搜索入口和用户状态。

**Source Data**:

- `SessionSummary.sessionId`
- `SessionSummary.title`
- `SessionSummary.updatedAt`
- `SessionSummary.runCount`
- `SessionSummary.messageCount`

**Validation Rules**:

- 标题为空时展示“新对话”。
- 标题过长时单行截断。
- 当前会话必须有明确选中态。

## Welcome Prompt Area

**Purpose**: 空会话首页的主视觉区域，帮助用户知道可以从哪里开始。

**Fields**:

- `headline`: 主标题。
- `subtitle`: 副标题。
- `suggestions`: 建议提示胶囊列表。

**Validation Rules**:

- 至少展示 4 个建议提示。
- 建议提示仅作为前端填充输入或视觉引导，不新增业务协议。

## Task Composer

**Purpose**: 用户提交任务、选择 Agent 和设置最大步骤数的核心入口。

**Source Data**:

- `AgentSummary[]`
- `selectedAgentId`
- `submitting`
- local `task`
- local `maxStep`
- local `error`

**Validation Rules**:

- 没有可用 Agent 时禁用发送。
- 空输入不能提交。
- 最大步数保持在现有允许范围内。
- 提交后清空输入，但不改变当前会话选择。

## Conversation Message

**Purpose**: 展示用户任务、Agent 思考/回答、活动摘要和错误。

**Source Data**:

- `RunSummary.task`
- `RunSummary.status`
- `RunSummary.summary`
- `RunSummary.error`
- `RuntimeEvent[]`

**Validation Rules**:

- 每个 run 至少展示一条用户消息。
- LLM response 作为 Agent 消息内容展示。
- tool/artifact 事件作为活动摘要展示。
- 错误状态使用柔和但明确的错误样式。

## Activity Summary

**Purpose**: 展示工具调用、artifact 创建和运行状态，默认简洁、按需展开。

**Source Data**:

- `RuntimeEvent.eventType`
- `ToolResultPayload.toolName`
- `ToolResultPayload.status`
- `ToolResultPayload.observation`
- `ArtifactReference.name`
- `ArtifactReference.summary`

**Validation Rules**:

- 不展示本地 storage 路径或 artifact 正文。
- 长 observation 必须换行或折叠，不得撑破消息列。
- 失败活动必须有失败视觉标识。
