# Tasks: Agent 运行控制台前端

**Input**: `specs/003-frontend-runtime-console/` 下的 `plan.md`、`spec.md`、`research.md`、`data-model.md`、`contracts/agent-runtime-gateway.md`、`quickstart.md`

**范围边界**: 仅创建或修改 `frontend/` 及本功能文档。不得修改 Java 后端、Controller、`ResponseBodyEmitter`、printer、ledger/replay 服务、数据库或 artifact storage。

**测试**: 本功能计划明确要求 Vitest、React Testing Library、Playwright 和桌面/移动截图验证；相关测试任务均已列出，应在对应实现前创建并先失败。

**组织方式**: 任务按用户故事拆分。`[P]` 表示可在此前置依赖完成后，与同阶段其他不同文件任务并行。`[US#]` 仅标记对应用户故事任务。

## Phase 1: Setup（共享初始化）

**Purpose**: 创建独立、可构建、可测试的前端工作区，不接入后端。

- [X] T001 创建 React + TypeScript + Vite 应用清单、脚本和依赖声明，写入 `frontend/package.json`。
- [X] T002 [P] 配置 TypeScript、Vite、路径别名和开发服务器，写入 `frontend/tsconfig.json`、`frontend/tsconfig.app.json`、`frontend/vite.config.ts`、`frontend/index.html`、`frontend/src/main.tsx`。
- [X] T003 [P] 配置 Tailwind 主题 token、全局 reset、字体、颜色、间距和状态样式基础，写入 `frontend/src/styles/index.css`、`frontend/src/styles/theme.css`。
- [X] T004 [P] 配置 Vitest、React Testing Library、user-event 和测试 setup，写入 `frontend/vite.config.ts`、`frontend/src/test/setup.ts`、`frontend/src/test/render.tsx`。
- [X] T005 [P] 配置 Playwright、桌面/移动项目和截图输出忽略规则，写入 `frontend/playwright.config.ts`、`frontend/e2e/.gitignore`、`frontend/.gitignore`。
- [X] T006 创建可运行的应用根与无障碍基础布局挂载点，写入 `frontend/src/app/App.tsx`、`frontend/src/app/AppShell.tsx`、`frontend/src/app/app.css`。

**Checkpoint**: `npm run dev`、`npm run test -- --run` 与 `npm run build` 可以加载应用骨架；此时不得请求 Java 服务。

---

## Phase 2: Foundational（阻塞性运行时基础）

**Purpose**: 完成所有用户故事共享的结构化运行模型、数据边界、事件归并和演示数据。此阶段完成前不得开始页面功能。

- [X] T007 创建与 `data-model.md` 及 `agent-runtime-gateway.md` 对齐的 Agent、Session、Run、Event、payload、Artifact 和错误 TypeScript 判别联合模型，写入 `frontend/src/domain/runtime/types.ts`。
- [X] T008 [P] 编写运行事件验证、`eventId` 去重、`sequence` 排序、终态保护和禁止 artifact 字段过滤的失败单元测试，写入 `frontend/src/domain/runtime/event-reducer.test.ts`。
- [X] T009 实现 `RuntimeConsoleState` reducer、action、selector 和事件归并规则，写入 `frontend/src/domain/runtime/event-reducer.ts`、`frontend/src/domain/runtime/selectors.ts`。
- [X] T010 [P] 定义前端唯一数据边界 `RuntimeDataSource` 与 `StartRunCommand`/`RunReplay` 合约类型，写入 `frontend/src/gateways/RuntimeDataSource.ts`。
- [X] T011 [P] 创建至少 3 个 Agent、10 个历史 Run、成功/失败/空数据和含 3 轮模型工具循环的安全演示 fixture，写入 `frontend/src/mocks/runtime-fixtures.ts`。
- [X] T012 实现可模拟延迟、重复事件、乱序事件、失败和回放的 `DemoRuntimeDataSource`，写入 `frontend/src/mocks/DemoRuntimeDataSource.ts`。
- [X] T013 实现 gateway 注入、初始 Agent 加载、Run 订阅取消和 reducer 分发的运行时 Context/Hook，写入 `frontend/src/app/RuntimeProvider.tsx`、`frontend/src/app/useRuntimeConsole.ts`。
- [X] T014 为 `DemoRuntimeDataSource` 与 `RuntimeProvider` 编写 mock gateway 的协议/集成测试，写入 `frontend/src/mocks/DemoRuntimeDataSource.test.ts`、`frontend/src/app/RuntimeProvider.test.tsx`。

**Checkpoint**: 应用可从 `DemoRuntimeDataSource` 加载结构化数据；相同事件不会重复出现，乱序事件仍按 sequence 显示，`RUN_COMPLETED`/`RUN_FAILED` 之后不被普通事件改回运行中。

---

## Phase 3: User Story 1 - 发起并观察 ReAct 任务（Priority: P1） 🎯 MVP

**Goal**: 用户能够选择 ReAct Agent、提交非空任务，并在当前工作区中观察从连接、运行到成功或失败的 Run 状态与最终结果。

**Independent Test**: 使用 `DemoRuntimeDataSource` 选择可用 ReAct Agent、提交任务，验证新 Run 立即出现，过程持续追加，完成后可读最终结论；改用失败 fixture 时保留已收过程并显示失败原因。

### Tests for User Story 1

- [X] T015 [P] [US1] 编写 Agent 选择、不可用 Agent、空任务校验和提交 command 的组件测试，写入 `frontend/src/features/agents/TaskComposer.test.tsx`。
- [X] T016 [P] [US1] 编写 Run 状态从连接/运行到完成与失败时的最终结果展示测试，写入 `frontend/src/features/runs/RunOverview.test.tsx`。
- [X] T017 [P] [US1] 编写用户提交成功 Run 和失败 Run 的 Playwright 端到端测试，写入 `frontend/e2e/run-submission.spec.ts`。

### Implementation for User Story 1

- [X] T018 [P] [US1] 实现 Agent 目录、ReAct 主路径标识、legacy 兼容标识与不可用状态展示，写入 `frontend/src/features/agents/AgentCatalog.tsx`、`frontend/src/features/agents/AgentOption.tsx`。
- [X] T019 [US1] 实现任务输入、Agent 选择、maxStep 校验、提交按钮 loading 状态和无障碍错误提示，写入 `frontend/src/features/agents/TaskComposer.tsx`。
- [X] T020 [P] [US1] 实现 Run 状态徽标、关联任务摘要、连接/运行/完成/失败/断连状态文案，写入 `frontend/src/features/runs/RunStatusBadge.tsx`、`frontend/src/features/runs/RunOverview.tsx`。
- [X] T021 [P] [US1] 实现最终结果安全 Markdown 渲染、失败信息和选中 artifact 引用摘要，写入 `frontend/src/features/runs/FinalResultPanel.tsx`、`frontend/src/components/shared/SafeMarkdown.tsx`。
- [X] T022 [US1] 将 Agent 目录、TaskComposer、RunOverview、最终结果和当前 Run 订阅接入应用主工作区，写入 `frontend/src/app/App.tsx`、`frontend/src/features/runs/CurrentRunWorkspace.tsx`。
- [X] T023 [US1] 为提交期间、无可用 Agent、连接错误、失败和未产生最终结果实现不阻断的空/错状态，写入 `frontend/src/features/agents/TaskComposer.tsx`、`frontend/src/features/runs/CurrentRunWorkspace.tsx`、`frontend/src/components/shared/EmptyState.tsx`。

**Checkpoint**: 只实现本阶段即可独立演示完整的“选 Agent -> 提交任务 -> 观察 Run -> 获得最终结果/失败原因”闭环。

---

## Phase 4: User Story 2 - 检查运行决策与工具过程（Priority: P1）

**Goal**: 用户能按稳定 sequence 检查 LLM、tool、observation、artifact、失败和最终结果事件，并展开安全、可读的详情。

**Independent Test**: 打开含多次模型/工具循环、observation、artifact 和长内容的演示 Run；验证类别、排序、摘要、折叠详情和 artifact 语义均正确。

### Tests for User Story 2

- [X] T024 [P] [US2] 编写时间线按 sequence 排序、去重节点、类别图标与长内容摘要/展开行为的组件测试，写入 `frontend/src/features/timeline/RunTimeline.test.tsx`。
- [X] T025 [P] [US2] 编写 tool observation、异常详情与 artifact 元数据不暴露路径/URL 的组件测试，写入 `frontend/src/features/timeline/EventDetailPanel.test.tsx`、`frontend/src/features/artifacts/ArtifactReferenceList.test.tsx`。
- [X] T026 [P] [US2] 编写多轮 ReAct 运行的时间线与详情交互 Playwright 测试，写入 `frontend/e2e/run-timeline.spec.ts`。

### Implementation for User Story 2

- [X] T027 [P] [US2] 实现有序 Run 时间线、事件节点、状态色、稳定高度和折叠控制，写入 `frontend/src/features/timeline/RunTimeline.tsx`、`frontend/src/features/timeline/TimelineEventItem.tsx`。
- [X] T028 [P] [US2] 实现按 `LLM_RESPONSE`、`TOOL_RESULT`、`ARTIFACT_CREATED`、终态区分的图标、摘要和显示文案，写入 `frontend/src/features/timeline/event-presentation.tsx`。
- [X] T029 [US2] 实现选中事件的详情面板，显示受控模型信息、工具参数摘要、observation、错误和关联 ID，写入 `frontend/src/features/timeline/EventDetailPanel.tsx`。
- [X] T030 [P] [US2] 实现只显示安全元数据与不透明引用的 artifact 列表、可见性/不可访问状态，写入 `frontend/src/features/artifacts/ArtifactReferenceList.tsx`、`frontend/src/features/artifacts/ArtifactReferenceItem.tsx`。
- [X] T031 [US2] 将时间线选择、详情面板、最终结果 artifact 关联和空/不完整数据提示接入当前 Run 工作区，写入 `frontend/src/features/runs/CurrentRunWorkspace.tsx`、`frontend/src/app/RuntimeProvider.tsx`。

**Checkpoint**: 用户无需查看日志即可从一个 ReAct Run 中识别执行顺序、模型/工具关系、支持决策的 observation、真实 artifact 和最终结果。

---

## Phase 5: User Story 3 - 按会话回看历史运行（Priority: P2）

**Goal**: 用户可在同一 session 内扫描历史 Run，并打开成功或失败 Run 的完整只读回放，不与当前 Run 串扰。

**Independent Test**: 使用具有至少 10 个 Run 的演示 session，选择成功与失败历史 Run；验证标题、状态、摘要、时间线和最终结果均属于选中 Run，且历史视图不显示为实时执行。

### Tests for User Story 3

- [X] T032 [P] [US3] 编写 session Run 列表排序、当前选中态、空历史和未找到状态的组件测试，写入 `frontend/src/features/sessions/RunHistoryList.test.tsx`。
- [X] T033 [P] [US3] 编写历史 replay 加载、失败 Run 呈现和切换 Run 后事件隔离的集成测试，写入 `frontend/src/features/sessions/useRunReplay.test.tsx`。
- [X] T034 [P] [US3] 编写成功与失败历史 Run 回放的 Playwright 端到端测试，写入 `frontend/e2e/session-replay.spec.ts`。

### Implementation for User Story 3

- [X] T035 [P] [US3] 实现 session 标题/统计和 Run 历史列表项（状态、时间、任务/结果摘要），写入 `frontend/src/features/sessions/SessionHeader.tsx`、`frontend/src/features/sessions/RunHistoryList.tsx`、`frontend/src/features/sessions/RunHistoryItem.tsx`。
- [X] T036 [US3] 实现列表 Run 的加载、选中、回放获取、请求取消和错误处理 hook，写入 `frontend/src/features/sessions/useRunReplay.ts`。
- [X] T037 [US3] 将历史 Run 选择与只读回放接入 reducer 和当前工作区，使当前实时 Run 与历史事件严格隔离，写入 `frontend/src/app/RuntimeProvider.tsx`、`frontend/src/features/runs/CurrentRunWorkspace.tsx`。
- [X] T038 [US3] 为无历史、Run 不存在、回放数据不完整和回放失败实现可恢复提示，写入 `frontend/src/features/sessions/RunHistoryList.tsx`、`frontend/src/components/shared/EmptyState.tsx`。

**Checkpoint**: 在不启动后端、不重新执行 Agent 的情况下，用户可查看同一 session 的成功和失败 Run 回放，并能清楚区分历史与实时状态。

---

## Phase 6: User Story 4 - 不同屏幕上的高效操作台（Priority: P2）

**Goal**: 桌面端保持导航、运行工作区和详情的高密度三栏扫描；窄屏端将辅助区域收纳为可访问 Sheet，而任务输入、状态、结果和时间线仍保持主路径。

**Independent Test**: 在 `1440x900` 与 `390x844` 视口执行提交任务和历史回放；验证无横向滚动、无重叠、导航与详情 Sheet 可通过键盘打开关闭。

### Tests for User Story 4

- [X] T039 [P] [US4] 编写移动端导航和详情 Sheet 的键盘、焦点恢复与打开/关闭组件测试，写入 `frontend/src/components/layout/MobileWorkspaceSheets.test.tsx`。
- [X] T040 [P] [US4] 编写桌面与移动工作流的 Playwright 截图和交互测试，写入 `frontend/e2e/responsive-console.spec.ts`。

### Implementation for User Story 4

- [X] T041 [P] [US4] 实现桌面三栏 CSS Grid、稳定滚动容器、宽度约束和断点 token，写入 `frontend/src/components/layout/DesktopConsoleLayout.tsx`、`frontend/src/styles/index.css`。
- [X] T042 [P] [US4] 实现移动端 session/history 与事件详情 Sheet、焦点管理、工具提示和图标按钮可访问名称，写入 `frontend/src/components/layout/MobileWorkspaceSheets.tsx`、`frontend/src/components/layout/MobileNavigation.tsx`。
- [X] T043 [US4] 将桌面布局与移动 Sheet 组装到 AppShell，确保任务输入、Run 状态、最终结果和时间线在所有断点保持可访问，写入 `frontend/src/app/AppShell.tsx`、`frontend/src/styles/index.css`。

**Checkpoint**: 主要任务流在桌面和移动视口均可完成，且截图无文字、按钮、面板或滚动区域重叠。

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: 完成跨故事质量、安全、性能和文档验收，不扩大到后端集成。

- [X] T044 [P] 为加载、空状态、数据不完整、重复 sequence、未知 schemaVersion 和断连状态补齐视觉/无障碍回归测试，写入 `frontend/src/app/App.test.tsx`、`frontend/src/domain/runtime/event-reducer.test.ts`。
- [X] T045 [P] 审查并收紧 `SafeMarkdown`、artifact 映射和 mock fixtures，确保不使用 `innerHTML`、`storageRef`、`storageKey`、本地路径、下载/预览 URL 或日志文本解析，修改 `frontend/src/components/shared/SafeMarkdown.tsx`、`frontend/src/domain/runtime/event-reducer.ts`、`frontend/src/mocks/runtime-fixtures.ts`。
- [X] T046 优化 150 事件 Run 的 selector、列表 key、折叠详情和滚动稳定性，并补充性能回归用例，修改 `frontend/src/domain/runtime/selectors.ts`、`frontend/src/features/timeline/RunTimeline.tsx`、`frontend/src/features/timeline/RunTimeline.test.tsx`。
- [X] T047 运行并修复 lint、类型检查、单元/组件测试、Playwright 端到端与两种视口截图，更新 `frontend/package.json`、`frontend/e2e/run-submission.spec.ts`、`frontend/e2e/run-timeline.spec.ts`、`frontend/e2e/session-replay.spec.ts`、`frontend/e2e/responsive-console.spec.ts`、`specs/003-frontend-runtime-console/quickstart.md`。
- [X] T048 按 `quickstart.md` 执行人工验收，记录前端演示数据覆盖范围、未实现的后端 gateway 与验证结果，更新 `specs/003-frontend-runtime-console/quickstart.md`。

**Checkpoint**: 前端可独立运行、构建并通过自动化与视觉验收；文档明确后端仍未接入，且没有越过本次前端范围。

---

## Dependencies & Execution Order

### Phase Dependencies

```text
Phase 1 Setup
    -> Phase 2 Foundational
        -> Phase 3 US1: 发起并观察 ReAct 任务 (MVP)
        -> Phase 4 US2: 决策与工具时间线
        -> Phase 5 US3: session 历史回放
        -> Phase 6 US4: 响应式操作台
            -> Phase 7 Polish
```

US2、US3、US4 均可在 Phase 2 后并行开发，但推荐按 `US1 -> US2 -> US3 -> US4` 集成，以便先建立可操作 Run，再扩展时间线、回放和响应式布局。Phase 7 依赖所有目标故事完成。

### User Story Dependencies

- **US1（P1）**: 依赖 Phase 2；不依赖其他故事，是建议的 MVP。
- **US2（P1）**: 依赖 Phase 2；可使用 fixture 独立构建，最终集成到 US1 的当前 Run 工作区。
- **US3（P2）**: 依赖 Phase 2；可使用 fixture 独立验证，最终与当前 Run reducer 共享但不共享事件集合。
- **US4（P2）**: 依赖 Phase 2；布局组件可独立开发，最终需要装配已完成的 Agent、Run、时间线与历史区域。

### Parallel Opportunities

- Phase 1 的 T002-T005 可与 T001 完成后并行；T003/T004/T005 互不改写同一核心文件时需在实现中协调 `vite.config.ts` 的合并。
- Phase 2 的 T008、T010、T011 可并行；T009 依赖 T007/T008，T012 依赖 T007/T010/T011，T013 依赖 T009/T010/T012。
- 每个故事中标记 `[P]` 的测试和不同组件可并行；同一文件的修改必须按任务序列合并。
- US2、US3、US4 可以由不同开发者在 Phase 2 完成后并行启动，集成任务 T031、T037、T043 需在对应基础组件完成后执行。

## Parallel Examples

### User Story 1

```text
T015 TaskComposer component test
T016 RunOverview component test
T017 Run submission Playwright flow

T018 Agent catalog components
T020 Run status and overview components
T021 Final result and safe Markdown components
```

### User Story 2

```text
T024 Timeline behavior test
T025 Detail/artifact safety test
T026 Timeline Playwright flow

T027 Timeline components
T028 Event presentation mapping
T030 Artifact metadata components
```

### User Story 3

```text
T032 History list component test
T033 Replay hook integration test
T034 Replay Playwright flow

T035 Session and history list components
```

### User Story 4

```text
T039 Mobile Sheet accessibility test
T040 Desktop/mobile screenshot flow

T041 Desktop grid layout
T042 Mobile Sheet and navigation
```

## Implementation Strategy

### MVP First（仅 US1）

1. 完成 Phase 1 和 Phase 2，确保 demo gateway 与事件 reducer 可信。
2. 完成 US1 的 T015-T023。
3. 执行 `frontend` 的单元/组件测试和 `run-submission.spec.ts`。
4. 在不启动 Java 服务的条件下演示 Agent 选择、提交、成功 Run 与失败 Run。
5. 此时可交给用户体验第一版的基本运行闭环；随后再推进时间线、回放和响应式工作台。

### Incremental Delivery

1. US1: 可发起并观察任务。
2. US2: 可解释模型、工具、observation 和 artifact。
3. US3: 可回看 session 历史事实。
4. US4: 可在桌面与移动端稳定操作。
5. Polish: 以质量门禁确认安全边界、性能和视觉布局。
