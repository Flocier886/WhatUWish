# UI Contract: AI Chat UI Refresh

本合同定义本次 UI refresh 对用户可见行为的约束，不新增后端接口。

## In-Scope Inputs

UI 只能消费以下现有前端数据：

- `RuntimeConsoleState`
- `SessionSummary[]`
- `AgentSummary[]`
- `RunSummary`
- `RuntimeEvent[]`
- `ArtifactReference`
- `StartRunCommand`

## Explicit Non-Contracts

以下能力不属于本次合同：

- 前端直接读取数据库。
- 前端直接读取本地 artifact storage。
- 前端解析后端日志文本作为业务展示协议。
- 新增 artifact 下载、预览 URL 或全文读取能力。
- 新增 SSE schema 或后端 DTO 字段。

## Layout Contract

### Desktop

- 左侧会话栏默认展开，宽度约为 260px 至 300px。
- 主对话区域居中，内容列最大宽度受控。
- 输入区位于主区域底部附近，空状态时与欢迎内容形成首屏组合。
- 侧栏收起后仍保留展开按钮。

### Narrow / Mobile

- 左侧会话栏不常驻占宽。
- 顶部提供打开会话导航的按钮。
- 会话导航以覆盖层或抽屉形式出现，并提供关闭按钮。
- 输入区工具栏允许换行，不能造成横向滚动。

## Visual Contract

- 页面背景使用柔和浅色，不使用厚重后台控制台灰。
- 主要容器使用较大圆角、浅边框、克制阴影。
- 选中态使用柔和背景和色彩点缀，而不是高对比粗边框。
- 功能入口以图标 + 短标签或胶囊形式呈现。
- 错误样式使用红色语义，但背景必须柔和。

## Interaction Contract

- 点击建议提示可以将建议文案填入输入框，或至少作为可点击视觉入口提供明确反馈。
- 点击新建聊天必须调用现有 `createSession` 流程。
- 点击历史会话必须调用现有 `selectSession` 流程。
- 提交任务必须继续调用现有 `startRun` 流程，并传递 `agentId`、`sessionId`、`task`、`maxStep`。
- 侧栏收起/展开只影响布局，不改变当前会话。

## Accessibility Contract

- 新建聊天、侧栏收起/展开、移动端打开/关闭导航、发送按钮必须有可访问名称。
- 输入框必须有 label 或 screen-reader-only label。
- 选中会话应通过视觉和 `aria-current` 或等效语义表达。
- 键盘焦点样式必须清晰可见。
