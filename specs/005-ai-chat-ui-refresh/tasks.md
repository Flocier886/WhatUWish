# Tasks: AI Chat UI Refresh

**Input**: Design documents from `specs/005-ai-chat-ui-refresh/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/ui-contract.md](./contracts/ui-contract.md), [quickstart.md](./quickstart.md)

**Tests**: 本次用户未要求严格 TDD，但 UI refresh 必须至少通过构建校验，并尽量保持现有 RTL 测试语义可用。

**Organization**: Tasks are grouped by user story to enable independent implementation and testing.

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: 建立视觉改造边界和共享设计 token。

- [X] T001 审计现有主入口、侧栏、输入区、对话流与全局样式文件：`frontend/src/app/App.tsx`, `frontend/src/features/sessions/SessionSidebar.tsx`, `frontend/src/features/agents/TaskComposer.tsx`, `frontend/src/features/conversation/ConversationStream.tsx`, `frontend/src/styles/index.css`, `frontend/src/styles/theme.css`
- [X] T002 在 `frontend/src/styles/theme.css` 中更新 AI 应用风格的颜色、阴影、圆角、字体和语义 token

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: 先重塑 App shell 与响应式基础，避免后续组件各自为战。

- [X] T003 在 `frontend/src/app/App.tsx` 中整理主 shell 结构，保留现有会话选择、新建、提交和侧栏收缩状态
- [X] T004 在 `frontend/src/styles/index.css` 中建立新的 `.chat-workspace`, `.chat-topbar`, `.chat-layout`, `.chat-main` 基础布局与响应式规则

**Checkpoint**: 主页面仍可加载，左侧栏和主对话区域结构不丢失。

---

## Phase 3: User Story 1 - 打开页面即获得主流 AI 应用质感 (Priority: P1) 🎯 MVP

**Goal**: 空会话首屏呈现现代 AI 应用首页质感。

**Independent Test**: 打开空会话，确认欢迎标题、建议胶囊、大输入区、柔和背景和主内容居中全部可见。

### Implementation for User Story 1

- [X] T005 [US1] 在 `frontend/src/features/conversation/ConversationStream.tsx` 中重做空会话 welcome，加入品牌徽标、副标题和建议提示胶囊
- [X] T006 [US1] 在 `frontend/src/styles/index.css` 中实现 welcome 区、建议胶囊、主画布背景和首屏垂直布局

**Checkpoint**: 空状态已明显区别于后台控制台风格。

---

## Phase 4: User Story 2 - 保留并美化左侧会话工作区 (Priority: P1)

**Goal**: 左侧栏像成熟 AI 应用侧边栏，同时保留新建、历史、选中和收缩能力。

**Independent Test**: 展开/收起侧栏、切换会话、新建会话，确认功能继续可用且视觉层级清晰。

### Implementation for User Story 2

- [X] T007 [US2] 在 `frontend/src/features/sessions/SessionSidebar.tsx` 中加入品牌区、搜索入口、历史分组、底部用户/状态区域和更明确的 aria 语义
- [X] T008 [US2] 在 `frontend/src/styles/index.css` 中实现侧栏展开态、收起态、会话项、搜索入口、底部用户区和移动覆盖层样式

**Checkpoint**: 左侧栏既保留原功能，又具备参考 AI 应用的导航质感。

---

## Phase 5: User Story 3 - 输入区像 AI 应用而非普通表单 (Priority: P1)

**Goal**: 输入区成为主视觉交互组件，工具栏轻量、发送按钮明确、错误提示温和。

**Independent Test**: 输入、选择 Agent、调整 maxStep、提交和校验失败都正常。

### Implementation for User Story 3

- [X] T009 [US3] 在 `frontend/src/features/agents/TaskComposer.tsx` 中重排输入区结构，加入工具胶囊、建议风格按钮、清晰发送按钮和用户可见中文文案
- [X] T010 [US3] 在 `frontend/src/styles/index.css` 中实现大圆角 composer、工具条、选择器、步数控件、发送按钮、错误提示和移动端换行

**Checkpoint**: 输入区不再像普通表单，且原有提交能力完整保留。

---

## Phase 6: User Story 4 - 对话流与运行过程更易读 (Priority: P2)

**Goal**: 用户消息、Agent 消息、工具活动、artifact 和错误状态使用统一的现代消息流视觉。

**Independent Test**: 打开有历史 run 的会话，确认消息和活动摘要清晰、不撑破布局。

### Implementation for User Story 4

- [X] T011 [US4] 在 `frontend/src/features/conversation/ConversationStream.tsx` 中优化用户/Agent 消息、运行中提示、活动摘要和错误文案
- [X] T012 [US4] 在 `frontend/src/styles/index.css` 中实现消息气泡、头像、活动折叠项、失败态、Markdown 内容和长内容保护

**Checkpoint**: 对话和执行过程默认低噪声、按需展开。

---

## Phase 7: User Story 5 - 桌面与窄屏都保持舒适 (Priority: P2)

**Goal**: 桌面、窄屏和移动端均无横向溢出，侧栏与输入区可用。

**Independent Test**: 在桌面和手机宽度验证侧栏、消息流和输入区。

### Implementation for User Story 5

- [X] T013 [US5] 在 `frontend/src/app/App.tsx` 和 `frontend/src/styles/index.css` 中完善移动端导航打开/关闭、遮罩和主内容自适应
- [X] T014 [US5] 在 `frontend/src/styles/index.css` 中补齐小屏输入区、工具栏、消息气泡和侧栏覆盖层防溢出规则

**Checkpoint**: 移动端核心对话路径可用。

---

## Phase 8: Polish & Cross-Cutting Concerns

**Purpose**: 构建、测试、热更新确认和任务状态回填。

- [X] T015 运行 `npm run build` 验证前端类型检查和生产构建
- [X] T016 视情况运行相关 Vitest 测试，若既有测试因可见文案变化失败则同步修正测试断言
- [X] T017 检查本地 Vite dev 服务 `http://127.0.0.1:5174/` 是否仍可访问并完成热更新
- [X] T018 将已完成任务在 `specs/005-ai-chat-ui-refresh/tasks.md` 中标记为 `[X]`

## Dependencies & Execution Order

```text
Phase 1 Setup
  -> Phase 2 Foundational
    -> US1
    -> US2
    -> US3
    -> US4
    -> US5
      -> Phase 8 Polish
```

- US1、US2、US3 都依赖基础布局 token 和 App shell。
- US4 可在输入区与侧栏完成后独立优化。
- US5 在桌面视觉稳定后统一补齐响应式。

## Parallel Opportunities

- T005/T007/T009/T011 分别触达不同组件，可在基础布局完成后并行设计，但最终 CSS 合并需串行。
- T006/T008/T010/T012/T014 都修改 `frontend/src/styles/index.css`，实际执行时必须串行，避免样式覆盖混乱。

## Implementation Strategy

### MVP First

1. 完成 T001-T004，建立新视觉基础。
2. 完成 US1 和 US3，让空状态与输入区先变成主流 AI 应用风格。
3. 完成 US2，保留并美化用户已认可的左侧架构。
4. 完成 US4/US5，覆盖真实对话流和响应式。
5. 运行构建并确认 dev 服务仍可访问。

### Incremental Delivery

1. 首屏质感升级。
2. 侧栏工作区升级。
3. 输入区升级。
4. 对话流升级。
5. 响应式和可访问性收尾。

## Notes

- 不新增后端协议。
- 不读取本地 artifact storage。
- 不复制第三方品牌资产。
- 中文文案如因历史编码问题影响用户可见体验，可在本次触达组件中修正。
