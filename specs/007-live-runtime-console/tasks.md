# Tasks: 实时运行输出工作台

**Input**: `specs/007-live-runtime-console/` 的规格、计划、研究、数据模型和接口契约。

**Prerequisites**: `plan.md`、`spec.md`、`research.md`、`data-model.md`、`contracts/runtime-stream.md`、`quickstart.md`。

**Tests**: 本功能明确要求自动化验证。先建立或更新测试，再实现对应代码；浏览器测试使用受控 API/SSE 响应，不依赖外部 LLM。

**Organization**: 任务按用户故事组织。每个故事完成后可独立验收，不依赖 Replay。

## Phase 1: Setup

**Purpose**: 确认现有前端、后端和浏览器测试基线，并使本轮真实 API 地址成为可配置运行条件。

- [ ] T001 记录并运行当前前端 lint、Vitest、build 基线，审计 `frontend/package.json`、`frontend/vite.config.ts` 与 `frontend/playwright.config.ts`
- [ ] T002 [P] 为前端 API 根地址增加安全的环境变量示例和开发说明，修改 `frontend/.env.example` 与 `frontend/vite.config.ts`
- [ ] T003 [P] 为 Runtime Event SSE 响应关联头补充 trigger 层自动化契约测试，修改 `ai-agent-station-study-trigger/src/test/`，验证 `X-Run-Id`、`X-Request-Id` 与 CORS expose headers

---

## Phase 2: Foundational

**Purpose**: 完成所有故事共同依赖的正式流契约、事件验证和可测试 gateway 基础。

- [ ] T004 在 `ai-agent-station-study-trigger/src/main/java/com/flocier/trigger/http/RuntimeEventController.java` 设置并 CORS 暴露 `X-Run-Id`、`X-Request-Id`，不改变 `RuntimeEvent v1` 类型或 ledger 语义
- [ ] T005 [P] 在 `frontend/src/gateways/RuntimeDataSource.ts` 定义正式 Run 连接、SSE 消费和可选本地会话能力的清晰接口，保留 `DemoRuntimeDataSource` 的测试注入边界
- [ ] T006 [P] 在 `frontend/src/domain/runtime/types.ts` 扩展流连接、事件校验和展示状态的前端类型，不混入 Replay、存储路径或 artifact 正文
- [ ] T007 [P] 先在 `frontend/src/gateways/RuntimeEventApiDataSource.test.ts` 建立 POST SSE 帧解析、CRLF/chunk 分割、heartbeat、无效 JSON、关联字段不一致和中断的失败测试
- [ ] T008 在 `frontend/src/gateways/RuntimeEventApiDataSource.ts` 实现正式 Agent 查询、POST SSE、响应头关联、可取消读取和严格 Runtime Event 验证，使 T007 通过
- [ ] T009 在 `frontend/src/domain/runtime/event-reducer.test.ts` 补充连接状态、冲突 sequence、终态保护和 artifact 禁止字段的回归用例
- [ ] T010 在 `frontend/src/domain/runtime/event-reducer.ts` 与 `frontend/src/domain/runtime/types.ts` 完成 reducer 状态归并和数据完整性提示，使 T009 通过

**Checkpoint**: 正式后端流已拥有明确关联和前端可验证的安全解析基础；任何用户故事都可以开始。

---

## Phase 3: User Story 1 - 实时观察一次 Agent 运行 (Priority: P1) MVP

**Goal**: 用户提交任务后，前端从正式 API 接收并显示同一次真实 Run 的全程事件。

**Independent Test**: 用受控 fetch/SSE 响应提交任务，验证 Run 从连接、接收事件到终态的状态变化；在配置真实后端时能完成一次 ReAct 运行。

- [ ] T011 [P] [US1] 在 `frontend/src/app/RuntimeProvider.test.tsx` 添加正式连接建立、首事件不丢失、终态收束和连接失败保留已收内容的测试
- [ ] T012 [US1] 在 `frontend/src/app/RuntimeProvider.tsx` 将默认数据源切换为 `RuntimeEventApiDataSource`，协调 Run 建档与 `subscribeRunEvents` 生命周期，并保留 demo 注入测试能力
- [ ] T013 [US1] 在 `frontend/src/mocks/DemoRuntimeDataSource.ts` 与 `frontend/src/mocks/DemoRuntimeDataSource.test.ts` 适配重构后的 gateway 契约，保持既有 mock 测试和夹具可用
- [ ] T014 [US1] 在 `frontend/src/app/App.tsx`、`frontend/src/features/agents/TaskComposer.tsx` 和 `frontend/src/features/conversation/ConversationStream.tsx` 接入连接中/运行中/终态可见反馈，避免重复提交和错误成功状态
- [ ] T015 [US1] 在 `frontend/e2e/live-runtime-stream.spec.ts` 使用 route mock 一次正式 POST SSE 流，验证提交、关联、事件出现和完成/失败路径

**Checkpoint**: 不依赖 demo 事件即可完成一次实时 Run 的提交与展示；后端可通过 quickstart 做真实联调。

---

## Phase 4: User Story 2 - 读懂不同类别的运行信息 (Priority: P1)

**Goal**: 用户能通过不同层次、标签、状态和展开信息理解所有既有 Runtime Event 类型。

**Independent Test**: 使用覆盖七类事件的夹具渲染会话流与时间线，验证每种事件具备预期文案、状态、详情和 artifact 安全边界。

- [ ] T016 [P] [US2] 在 `frontend/src/features/timeline/event-presentation.test.tsx` 为七类 Runtime Event、工具成功/失败、空 observation 与 artifact 摘要缺失建立呈现规则测试
- [ ] T017 [P] [US2] 在 `frontend/src/features/conversation/ConversationStream.test.tsx` 补充工具 detail、失败内容、artifact 安全元数据和终态内容的用户可见测试
- [ ] T018 [US2] 在 `frontend/src/features/timeline/event-presentation.tsx` 和 `frontend/src/features/timeline/TimelineEventItem.tsx` 完成七类事件的语义化文案、图标、语气与可展开详情
- [ ] T019 [US2] 在 `frontend/src/features/conversation/ConversationStream.tsx`、`frontend/src/features/artifacts/ArtifactReferenceItem.tsx` 和 `frontend/src/features/runs/FinalResultPanel.tsx` 重构聊天流的状态、工具、artifact、成功和失败 Renderer，使 T017 通过
- [ ] T020 [US2] 在 `frontend/src/styles/index.css` 增强不同信息类型的层级、状态色、折叠 detail、长文本换行和窄屏尺寸约束，保持页面非日志式且不使用工具名硬编码皮肤

**Checkpoint**: 所有七类事件都能被清楚理解；工具结果与 artifact 不泄漏不应展示的内部字段。

---

## Phase 5: User Story 3 - 获得自然稳定的流式阅读体验 (Priority: P2)

**Goal**: 已到达文本和活动以自然、平稳的节奏出现，用户可控制是否跟随最新输出。

**Independent Test**: 输入短间隔文本和活动事件，在底部与回看旧内容两种状态下验证渐进显示、合帧滚动和未读提示。

- [ ] T021 [P] [US3] 在 `frontend/src/domain/runtime/presentation-queue.test.ts` 建立文本逐步揭示、动画帧合批、终态 flush 和不捏造未到达字符的测试
- [ ] T022 [P] [US3] 在 `frontend/src/features/conversation/useFollowLatestOutput.test.tsx` 建立底部自动跟随、用户回看停止跟随、未读提示和返回最新的测试
- [ ] T023 [US3] 在 `frontend/src/domain/runtime/presentation-queue.ts` 实现可测试的受控展示队列，在 `frontend/src/features/conversation/usePresentationQueue.ts` 中接入 React 生命周期
- [ ] T024 [US3] 在 `frontend/src/features/conversation/useFollowLatestOutput.ts` 实现滚动阈值、animation-frame 合并和返回最新控制，不在用户回看时强制滚动
- [ ] T025 [US3] 在 `frontend/src/features/conversation/ConversationStream.tsx` 接入渐进文本、进行中淡入提示、未读输出提示和跟随 hook
- [ ] T026 [US3] 在 `frontend/src/styles/index.css` 增加流式 reveal、活动淡入、光标/进行中提示和“返回最新”控制的稳定尺寸与 reduce-motion 可访问性样式
- [ ] T027 [US3] 在 `frontend/e2e/live-runtime-stream.spec.ts` 增加连续事件、用户回看和返回最新的浏览器验收场景

**Checkpoint**: 连续事件不会造成明显闪烁、布局跳跃或滚动抢夺；当前协议限制下的事件级流式展示达到自然阅读效果。

---

## Phase 6: User Story 4 - 在连接或数据异常时保持可理解 (Priority: P2)

**Goal**: 流连接和数据异常不会掩盖已接收内容，也不会误导用户认为运行已成功。

**Independent Test**: 模拟 HTTP 失败、网络中断、非法事件、重复事件和失败终态，验证状态、提示和内容保留。

- [ ] T028 [P] [US4] 在 `frontend/src/gateways/RuntimeEventApiDataSource.test.ts` 补充 HTTP 失败、缺失关联头、网络中断和取消读取的测试
- [ ] T029 [P] [US4] 在 `frontend/src/app/RuntimeProvider.test.tsx` 与 `frontend/src/domain/runtime/event-reducer.test.ts` 补充错误可见性、已收内容保留和终态互斥测试
- [ ] T030 [US4] 在 `frontend/src/app/RuntimeProvider.tsx`、`frontend/src/features/conversation/ConversationStream.tsx` 和 `frontend/src/features/agents/TaskComposer.tsx` 呈现连接错误、数据完整性问题和失败终态，并确保终态后停止进行中动画
- [ ] T031 [US4] 在 `frontend/src/styles/index.css` 完善错误、断连和数据提示的可读性、键盘焦点与窄屏布局

**Checkpoint**: 异常路径有明确状态和可阅读上下文，不会伪装为成功或抹去用户已经看到的信息。

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: 进行端到端视觉检查、构建验证、契约复核和真实 ReAct 联调。

- [ ] T032 [P] 根据最终实现更新 `specs/007-live-runtime-console/contracts/runtime-stream.md`、`specs/007-live-runtime-console/quickstart.md` 与 `frontend/.env.example`
- [ ] T033 [P] 运行 `frontend/package.json` 定义的 lint、Vitest 和 build，修复本功能范围内的类型、可访问性或样式回归
- [ ] T034 使用 `frontend/e2e/live-runtime-stream.spec.ts` 在桌面和 390px 视口运行 Playwright，检查截图中的滚动、重叠、长文本和新输出定位
- [ ] T035 运行 `mvn -pl ai-agent-station-study-domain,ai-agent-station-study-case,ai-agent-station-study-trigger -am -DskipTests compile`，并执行 `RuntimeEventSessionRegistryTest`
- [ ] T036 按 `specs/007-live-runtime-console/quickstart.md` 做一次真实 ReAct + 工具 + artifact 运行联调；若外部配置阻塞，记录具体缺口而不将模拟测试视作真实联调通过

## Dependencies & Execution Order

- Phase 1 完成后进入 Phase 2。
- Phase 2 是所有用户故事的阻塞前置；其中 T004、T005、T006、T007 可以并行，T008-T010 依赖各自测试或类型基础。
- US1 是 MVP。US2 依赖 US1 的真实事件进入会话流；US3 依赖 US1 的实时事件与会话容器；US4 依赖 Phase 2，可与 US2/US3 后半部分并行。
- Phase 7 依赖所有需要交付的用户故事。

## Parallel Opportunities

- T002、T003 可以并行。
- T004、T005、T006、T007 可以并行。
- T011、T013 可在 T008-T010 后并行准备。
- T016 与 T017 可以并行；T021 与 T022 可以并行；T028 与 T029 可以并行。
- T032 与 T033 可以并行，但 T034-T036 必须基于最终实现。

## Implementation Strategy

### MVP First

1. 完成 Phase 1 与 Phase 2。
2. 完成 US1，使用受控 POST SSE 验证正式数据源而非 mock。
3. 在真实后端可用时执行 quickstart 的最小真实 Run。

### Incremental Delivery

1. US1 打通事实传输。
2. US2 将事实变成可理解的语义化界面。
3. US3 优化流式阅读节奏和滚动控制。
4. US4 收紧异常状态与数据完整性反馈。
5. 最后统一做浏览器视觉检查与真实联调。
