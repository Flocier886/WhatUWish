# Phase 0 Research: Agent 运行控制台前端

## 决策 1：建立独立 React + TypeScript + Vite 前端工作区

- **Decision**: 在根目录新增 `frontend/`，采用 React 19、TypeScript 5.x 与 Vite 7。
- **Rationale**: 仓库是 Maven 多模块 Java 工程，未发现 `package.json`、锁文件、Vite、TypeScript、Vitest 或 Playwright 配置。独立工作区符合“前端先行、前后端隔离、本次不改后端”的范围，也为后续独立开发服务器与交付提供清晰边界。本机已具备 Node.js 24.13.0 和 npm 11.6.2。
- **Alternatives considered**:
  - 继续维护 `docs/dev-ops/nginx/html/index.html`：拒绝。它是运维目录内的旧式单文件演示页，手写 SSE 文本切分、直接指定过时端口、按旧 `type/subType/content` 渲染且使用 `innerHTML`，不适合作为 ReAct 控制台基础。
  - 在 Java 模块中生成静态页面：拒绝。会打破前后端隔离，并把前端迭代与后端构建耦合。
  - Vue 3：可行但未选择。项目当前前端方向和可访问组件、测试生态均适配 React，且没有现存前端代码需要兼容。

## 决策 2：使用 Tailwind、Radix、Lucide 和受控 Markdown 渲染建立工作台 UI

- **Decision**: 使用 Tailwind CSS 4 建立设计 token 和响应式布局；使用 Radix UI 的小范围无障碍基础件；使用 lucide-react 图标；使用 `react-markdown + remark-gfm + rehype-sanitize` 渲染结果和 observation。
- **Rationale**: 运行控制台需要密集但稳定的信息组织、窄屏收纳、可访问的详情抽屉和一致的状态反馈。Tailwind 和 token 可避免分散的临时样式；Radix 提供键盘、焦点和屏幕阅读器基础；Markdown 保持在组件树内净化渲染，避免旧页面的 HTML 注入风险。
- **Alternatives considered**:
  - 使用成品后台模板：拒绝。其卡片化和营销化布局不符合以 Run/事件扫描为中心的工作台，且难以控制领域语义。
  - 只用浏览器原生 `<details>` 和无图标文字按钮：拒绝。可访问性可以达到，但难以满足复杂移动 Sheet、工具提示和高密度工具操作体验。
  - 使用 `innerHTML` 渲染 Markdown：拒绝。存在不必要的内容注入风险。

## 决策 3：以 RuntimeDataSource 和 useReducer 隔离运行数据

- **Decision**: 定义唯一数据边界 `RuntimeDataSource`，首版实现 `DemoRuntimeDataSource`。应用使用 React Context + `useReducer` 管理 session、选择的 Run、事件归并、加载与失败状态。
- **Rationale**: 第一版要可完整体验但不能改后端；mock 适配器能模拟实时事件、回放和失败。集中 reducer 能确定性处理 `eventId` 去重、`sequence` 排序和终态保护，而不把 API 形状散落在组件中。规模为单一控制台，暂不需要外部全局状态库。
- **Alternatives considered**:
  - 组件内各自 `useState`：拒绝。容易导致新旧 Run 事件串扰、重复事件和终态被覆盖。
  - 立即使用 Zustand/Redux：拒绝。当前单一工作流不需要额外依赖；以后若出现跨页面共享和离线缓存再评估。
  - 直接消费现有 SSE：拒绝。当前事件缺少稳定 Run/请求关联、事件 ID、顺序和明确终态，页面将被迫解析文本或猜测关系。

## 决策 4：使用 versioned 浏览器 DTO，而不直接暴露 domain replay 类型

- **Decision**: 前端契约定义 `v1` runtime event envelope 与 Run/Replay view。未来后端在 Controller/Application adapter 中把 ledger/replay 投影为该 DTO；浏览器仅消费 DTO/SSE。
- **Rationale**: `ExecutionLedgerReadService` 已能关联并排序 Run、LLM、tool、artifact，`ExecutionReplayService` 已能生成带 `eventId`、`sequence` 和关联 ID 的只读事件，适合作为未来事实来源。但现有 `ReplayEvent` 是领域模型，artifact payload 包含 `storageRef`；直接序列化会泄露 storage 实现并把领域结构锁定为外部协议。
- **Alternatives considered**:
  - 直接输出 `ExecutionLedgerView` 或 `ReplayFactBundle`：拒绝。可能泄露内部 payload/storage 引用，并会把 frontend contract 绑定到领域模型演进。
  - 拼接现有 `{eventType,payload}` SSE 与历史 replay：拒绝。两者没有统一的 Run 关联和 sequence，无法稳定回放。

## 决策 5：按 sequence 归并实时事件，并以明确终态结束 Run

- **Decision**: 同一 Run 内以全局 `eventId` 幂等去重、以整数 `sequence` 升序展示；仅 `run.completed` 和 `run.failed` 能使 Run 进入终态，终态后忽略新增的非诊断事件并保留记录。
- **Rationale**: 当前实时流可无序抵达或重连后重复，时间字符串不可靠。现有 replay 的整数 `sequence` 已证明是适合展示的排序依据。清晰终态能防止连接关闭、错误文本或旧 `complete` payload 被误解为成功。
- **Alternatives considered**:
  - 仅按 `occurredAt` 排序：拒绝。相同时间戳、时钟差异和乱序到达会破坏模型/工具关系。
  - 收到流关闭即标记完成：拒绝。当前 stream close 没有正常/失败区分。

## 决策 6：验证采用单元、组件、端到端与截图四层

- **Decision**: Vitest 覆盖模型和 reducer；React Testing Library 覆盖组件交互；Playwright 覆盖提交/实时/回放用户流，并在 `1440x900` 与 `390x844` 视口执行截图验证。
- **Rationale**: 本功能的风险主要是事件状态机、复杂交互和响应式布局，单靠构建成功无法发现。截图检查特别用于验证文字溢出、侧栏收纳、事件详情和最终结果没有互相遮挡。
- **Alternatives considered**:
  - 只做手工浏览：拒绝。无法可靠回归 sequence 去重、终态和移动布局。
  - 只做单元测试：拒绝。不能覆盖实际键盘焦点、抽屉、滚动和窄屏布局。
