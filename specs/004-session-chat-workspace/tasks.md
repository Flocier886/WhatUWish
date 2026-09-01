# Tasks: Session Chat Workspace

**Input**: `specs/004-session-chat-workspace/` 下的 `spec.md`、`plan.md`、`research.md`、`data-model.md`、`contracts/session-runtime-gateway.md`、`quickstart.md`

**范围边界**: 仅修改 `frontend/` 和本功能规格文档。不得修改 Java Controller、printer、现有 SSE emitter、ledger/replay 服务、数据库或 artifact storage。

**测试要求**: 本功能包含 Session 状态迁移和主用户路径重构；必须先建立 Vitest/RTL 与 Playwright 用例，再完成对应实现。所有用户可见内容必须来自结构化 DTO/事件，禁止日志解析。

## Phase 1: Setup（共享准备）

**Purpose**: 为聊天式 Session 工作区建立可验证的视觉和测试基线。

- [X] T001 审计并更新前端测试辅助工具、Playwright 固定视口与截图输出规则，写入 `frontend/playwright.config.ts`、`frontend/src/test/render.tsx`、`frontend/e2e/.gitignore`
- [X] T002 [P] 建立聊天式 Session 工作区的设计 token、可收起导航与消息流样式基线，写入 `frontend/src/styles/theme.css`、`frontend/src/styles/index.css`

---

## Phase 2: Foundational（阻塞性会话与消息模型）

**Purpose**: 先让前端以 Session、消息和活动步骤作为状态模型，再实现任何界面改版。

- [X] T003 定义 `SessionSummary`、`ConversationMessage`、`ConversationActivity`、会话快照与状态模型判别联合类型，写入 `frontend/src/domain/runtime/types.ts`
- [ ] T004 [P] 为会话选择、会话消息去重/排序、跨会话隔离、实时与历史终态保护编写失败单元测试，写入 `frontend/src/domain/runtime/conversation-reducer.test.ts`
- [ ] T005 实现会话、消息和活动步骤的 reducer、actions、projection selector 与稳定排序规则，写入 `frontend/src/domain/runtime/conversation-reducer.ts`、`frontend/src/domain/runtime/conversation-selectors.ts`
- [X] T006 [P] 扩展唯一数据边界以声明 `listSessions`、`createSession`、`getConversation`，写入 `frontend/src/gateways/RuntimeDataSource.ts`
- [ ] T007 [P] 创建至少两个有历史消息的会话、一个空会话、同会话多 Run、成功/失败和多工具步骤的安全 fixture，写入 `frontend/src/mocks/conversation-fixtures.ts`
- [ ] T008 实现多 Session、新建会话、会话快照读取、乱序/重复流式事件和跨会话订阅的 Demo 数据源，写入 `frontend/src/mocks/DemoRuntimeDataSource.ts`
- [X] T009 将 `RuntimeProvider` 改造成会话加载、创建、选择、每会话订阅和消息投影的唯一运行时入口，写入 `frontend/src/app/RuntimeProvider.tsx`、`frontend/src/app/useRuntimeConsole.ts`
- [ ] T010 为 Demo 数据源和 RuntimeProvider 的会话创建、切换、隔离和订阅行为编写集成测试，写入 `frontend/src/mocks/DemoRuntimeDataSource.test.ts`、`frontend/src/app/RuntimeProvider.test.tsx`

**Checkpoint**: 前端可在不启动 Java 后端的情况下加载多个 Session；一条 Run 的结构化事件只会增量更新自己的 Session 消息流，切换会话不会丢失或混入内容。

---

## Phase 3: User Story 1 - 在一个会话中持续与 Agent 协作（Priority: P1）

**Goal**: 用户能将多次请求、Agent 流式进展和最终答复连续地阅读为一个聊天会话，而不是多个 Run 页面。

**Independent Test**: 在同一个 Session 连续发送两条演示消息，验证用户消息、活动步骤、最终答复均按顺序追加，第一条结果不被第二条覆盖。

### Tests for User Story 1

- [ ] T011 [P] [US1] 为用户消息、Agent 回复、历史消息段、活动段和失败消息的投影编写组件测试，写入 `frontend/src/features/conversation/ConversationMessageItem.test.tsx`、`frontend/src/features/conversation/ConversationStream.test.tsx`
- [ ] T012 [P] [US1] 为同 Session 多 Run 的连续聊天提交和流式完成编写 Playwright 用例，写入 `frontend/e2e/session-conversation.spec.ts`

### Implementation for User Story 1

- [ ] T013 [P] [US1] 实现用户消息、Agent 回复、系统提示和安全 Markdown 的消息项组件，写入 `frontend/src/features/conversation/ConversationMessageItem.tsx`、`frontend/src/features/conversation/ConversationMessageList.tsx`
- [ ] T014 [P] [US1] 实现按会话消息时间线渲染、自动滚动锚点、历史/实时状态说明和空会话欢迎状态，写入 `frontend/src/features/conversation/ConversationStream.tsx`
- [X] T015 [US1] 将现有 Run 概览、时间线和最终结果重组为当前 Session 的消息流投影，写入 `frontend/src/features/conversation/CurrentConversation.tsx`、`frontend/src/app/App.tsx`
- [X] T016 [US1] 将 Agent 选择、最大步数和提交动作收纳为聊天输入框工具栏，写入 `frontend/src/features/agents/TaskComposer.tsx`
- [ ] T017 [US1] 删除旧 Run 主工作区组合路径，保留必要的领域测试并迁移引用，修改 `frontend/src/features/runs/CurrentRunWorkspace.tsx`、`frontend/src/features/runs/RunOverview.tsx`、`frontend/src/features/runs/FinalResultPanel.tsx`

**Checkpoint**: 只实现本阶段即可演示“在一个会话中连续提问两次，看到各自过程和答案”的完整闭环。

---

## Phase 4: User Story 2 - 新建、切换和管理会话上下文（Priority: P1）

**Goal**: 用户能新建对话并在多个会话间切换，始终只看到当前会话的消息上下文。

**Independent Test**: 新建空会话、发送消息、切换到已有会话再切回，验证消息和执行状态严格隔离。

### Tests for User Story 2

- [X] T018 [P] [US2] 为会话列表排序、当前选中状态、新建对话和空会话提示编写组件测试，写入 `frontend/src/features/sessions/SessionSidebar.test.tsx`
- [X] T019 [P] [US2] 为新建会话、跨会话切换、消息隔离和返回原会话编写 Playwright 用例，写入 `frontend/e2e/session-navigation.spec.ts`

### Implementation for User Story 2

- [ ] T020 [P] [US2] 实现会话列表项、最近活动时间、当前选中态和“新建对话”命令，写入 `frontend/src/features/sessions/SessionList.tsx`、`frontend/src/features/sessions/SessionListItem.tsx`、`frontend/src/features/sessions/NewConversationButton.tsx`
- [ ] T021 [US2] 实现创建后自动选中、会话选择、输入框聚焦和会话加载错误恢复，写入 `frontend/src/app/RuntimeProvider.tsx`、`frontend/src/app/App.tsx`
- [ ] T022 [US2] 从默认导航中移除以 Run 为一级对象的历史列表，保留会话内部消息流中的历史 Run 段，修改 `frontend/src/features/sessions/RunHistoryList.tsx`、`frontend/src/features/sessions/useRunReplay.ts`

**Checkpoint**: 用户无需接触 Run 列表或技术概念，便可新建会话、切换会话并继续在原会话中协作。

---

## Phase 5: User Story 3 - 以直白方式了解 Agent 的执行进展（Priority: P1）

**Goal**: 用户能从聊天流看懂 Agent 正在做什么、是否完成或失败，必要的运行说明以内联展开方式提供。

**Independent Test**: 打开包含模型、工具、observation、artifact 和失败的演示会话，验证默认页面只显示简洁摘要，展开后仍不暴露受限信息，也没有右侧固定检查器。

### Tests for User Story 3

- [ ] T023 [P] [US3] 为事件到活动步骤的用户语言映射、折叠/展开、失败呈现和 artifact 字段过滤编写组件测试，写入 `frontend/src/features/conversation/ConversationActivity.test.tsx`
- [ ] T024 [P] [US3] 为流式工具步骤、内联详情、历史失败消息和无右侧详情栏编写 Playwright 用例，写入 `frontend/e2e/conversation-activity.spec.ts`

### Implementation for User Story 3

- [ ] T025 [P] [US3] 实现模型、工具、artifact、完成和失败事件到用户可理解活动步骤的展示映射，写入 `frontend/src/features/conversation/activity-presentation.tsx`
- [ ] T026 [US3] 实现内联活动摘要、进度状态、可展开受控说明和 artifact 元信息，写入 `frontend/src/features/conversation/ConversationActivity.tsx`、`frontend/src/features/artifacts/ArtifactReferenceList.tsx`
- [ ] T027 [US3] 删除桌面常驻 `EventDetailPanel` 和旧时间线主视觉路径，并将选择/展开行为接入消息流，修改 `frontend/src/app/App.tsx`、`frontend/src/app/AppShell.tsx`、`frontend/src/components/layout/DesktopConsoleLayout.tsx`、`frontend/src/features/timeline/EventDetailPanel.tsx`

**Checkpoint**: 不看日志、不打开调试面板，用户也能理解执行进展；原始运行详情不会默认侵占主页面。

---

## Phase 6: User Story 4 - 保持干净并在窄屏可用（Priority: P2）

**Goal**: 桌面提供可收起会话侧栏，窄屏将会话导航和活动详情放入可关闭 Sheet，核心聊天流始终居中清晰。

**Independent Test**: 在 `1440x900` 和 `390x844` 视口下新建会话、切换会话、提交消息、展开步骤，确认没有横向溢出、重叠或常驻右栏。

### Tests for User Story 4

- [ ] T028 [P] [US4] 为桌面侧栏收起/展开、移动 Sheet 焦点恢复和活动详情 Sheet 编写 RTL 测试，写入 `frontend/src/components/layout/SessionNavigation.test.tsx`、`frontend/src/components/layout/MobileWorkspaceSheets.test.tsx`
- [X] T029 [P] [US4] 为桌面/移动聊天工作流、侧栏收纳和截图检查编写 Playwright 测试，写入 `frontend/e2e/responsive-session-workspace.spec.ts`

### Implementation for User Story 4

- [ ] T030 [P] [US4] 实现可收起的桌面会话导航和无右栏的主聊天布局，写入 `frontend/src/components/layout/DesktopConsoleLayout.tsx`、`frontend/src/components/layout/SessionNavigation.tsx`
- [ ] T031 [P] [US4] 实现移动会话导航、活动详情 Sheet、图标工具提示与焦点恢复，写入 `frontend/src/components/layout/MobileWorkspaceSheets.tsx`、`frontend/src/components/layout/MobileNavigation.tsx`
- [X] T032 [US4] 统一聊天列、输入框、消息流、收起侧栏和移动覆盖层的视觉层级，修改 `frontend/src/styles/index.css`、`frontend/src/styles/theme.css`、`frontend/src/app/AppShell.tsx`

**Checkpoint**: 在所有目标视口中，用户首先看到对话，辅助信息按需进入，移动 Sheet 不会被固定输入框或其他元素遮挡。

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: 关闭安全、性能、可访问性、文档和视觉验收缺口。

- [X] T033 [P] 审计消息和活动投影，验证不使用 `innerHTML`、日志解析、`storageRef`、`storageKey`、路径、URL 或 artifact 正文，并补充回归测试，修改 `frontend/src/features/conversation/`、`frontend/src/domain/runtime/conversation-reducer.test.ts`
- [ ] T034 [P] 验证大量历史消息/150 活动步骤的稳定 key、顺序、滚动和渲染性能，修改 `frontend/src/domain/runtime/conversation-selectors.ts`、`frontend/src/features/conversation/ConversationStream.test.tsx`
- [X] T035 更新开发与人工验收记录，明确 Demo 多 Session 覆盖范围和未来 gateway 边界，修改 `specs/004-session-chat-workspace/quickstart.md`
- [X] T036 运行并修复 lint、类型检查、Vitest、Playwright、桌面/移动截图与手工验收，更新 `frontend/e2e/`、`specs/004-session-chat-workspace/quickstart.md`

## Dependencies & Execution Order

```text
Phase 1 Setup
    -> Phase 2 Foundational
        -> US1: 同会话连续协作
        -> US2: 新建与切换会话
        -> US3: 直白的执行进展
        -> US4: 收纳与响应式体验
            -> Phase 7 Polish
```

- US1、US2、US3 均依赖会话与消息投影基础；推荐顺序为 `US1 -> US2 -> US3 -> US4`，以先建立正确聊天流、再扩展导航和渐进信息。
- US2 的多 Session 选择依赖 T003-T010，但不依赖 US3 的活动详情视觉。
- US4 依赖所有核心组件已接入 App，避免为旧 Run 面板保留响应式分支。

## Parallel Opportunities

- Phase 2 的 T004、T006、T007 可在 T003 后并行；T005、T008、T009 按数据依赖串行。
- 每个故事中 `[P]` 的测试与不同组件可并行，但同一文件的最终集成必须按任务顺序合并。
- T033、T034、T035 可在四个用户故事完成后并行执行。

## Implementation Strategy

### MVP First

1. 完成 T001-T010，确保多 Session、消息投影和订阅隔离可信。
2. 完成 US1 的 T011-T017，先交付单 Session 连续聊天体验。
3. 执行 US1 组件与浏览器测试；这时已经能从一个会话连续发起多次 Agent 请求。
4. 再实现 US2 的新建/切换、US3 的渐进活动信息和 US4 的收纳布局。

### Incremental Delivery

1. US1：正确的聊天主阅读路径。
2. US2：多会话和新建对话。
3. US3：可信但不打扰用户的执行过程。
4. US4：桌面/移动端的干净收纳体验。
5. Polish：视觉、可访问性、安全和性能验收。
