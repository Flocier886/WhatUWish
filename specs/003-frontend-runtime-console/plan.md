# Implementation Plan: Agent 运行控制台前端

**Branch**: `260723-flocier-frontend-build` | **Date**: 2026-07-23 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/003-frontend-runtime-console/spec.md`

## Summary

在仓库根目录新增独立的 `frontend/` 浏览器应用，交付面向 ReAct 主路径的专业 Agent 运行控制台。应用提供 Agent 选择、任务输入、模拟实时 Run、运行时间线、事件详情、最终结果、artifact 元信息和同一 session 的历史回放。第一版只使用演示运行数据，所有页面通过 `RuntimeDataSource` 消费数据；它为未来由后端提供的 versioned HTTP/SSE DTO 预留替换位，但本次不修改任何 Java、Controller、ledger、replay、printer 或 SSE 代码。

## Technical Context

**Language/Version**: TypeScript 5.x；React 19；Node.js 24.13.0（本机已验证）

**Primary Dependencies**: Vite 7、Tailwind CSS 4、Radix UI（仅 Dialog、Sheet、Select、Tooltip、ScrollArea 等可访问基础件）、lucide-react、react-markdown、remark-gfm、rehype-sanitize

**Storage**: 首版无持久化存储；演示 Agent、session、Run 与事件数据保存在前端 mock 模块和内存状态中

**Testing**: Vitest、React Testing Library、`@testing-library/user-event`；Playwright 端到端交互与桌面/移动截图验证

**Target Platform**: 现代 Chromium 浏览器；桌面优先，响应式支持窄屏移动浏览器

**Project Type**: 独立单页 Web 应用，未来通过受控 HTTP/SSE 数据源与现有 Java 服务对接

**Performance Goals**: 本地演示数据下首次可操作渲染不超过 3 秒；单个 Run 150 个事件的接收、去重和排序不产生明显交互卡顿；历史 Run 切换在 1 秒内完成

**Constraints**: 仅新增 `frontend/` 与 feature 文档；页面不得直连数据库、Repository 或本地 artifact storage；不得从自然语言日志推导事件关系；artifact 只展示受控元数据与不透明引用；不改变 ReAct observation/context 注入和 ledger 事实语义

**Scale/Scope**: 一个运行控制台工作流；演示数据覆盖至少 3 个 Agent、1 个含 10 个 Run 的 session、成功/失败/空状态以及每 Run 至少 3 轮模型工具过程

## Constitution Check

| 原则 | 计划中的落实 | 结果 |
|------|--------------|------|
| Structured Fact First | 前端只消费 `RuntimeDataSource` 的结构化 Run/事件模型；事件以显式 ID 和 sequence 建模，拒绝日志解析。 | PASS |
| Clear Layer Boundaries | 新增独立前端目录；页面、状态、gateway、mock 数据分层；本次不触及 Java 主链路或 Python 工具。 | PASS |
| Protocol Before Convenience | `contracts/agent-runtime-gateway.md` 定义 versioned 实时与回放契约、payload 白名单和终态规则。 | PASS |
| Ledger and Memory Are First-Class | 历史回放的未来数据来源是现有 ledger/replay 的受控适配，而不是平行日志；本次不改变 memory。 | PASS |
| Controlled Evolution Over One-Off Patches | 以 `RuntimeDataSource` 抽象隔离 Demo 与未来 HTTP/SSE 实现；旧 SSE 只作为审计背景，未被前端解析或绑定。 | PASS |

**Phase 0 前门禁**: 通过。唯一的新增前端工作区是因为仓库不存在可复用的正式前端工程，且该隔离正是本功能的授权边界。

**Phase 1 后复检**: 通过。数据模型和契约保持 domain ledger/replay 与浏览器传输的边界，明确过滤 artifact storage 引用和未受控的请求/提示词内容。

## Project Structure

### Documentation (this feature)

```text
specs/003-frontend-runtime-console/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   └── agent-runtime-gateway.md
└── checklists/
    └── requirements.md
```

### Source Code (repository root)

```text
frontend/
├── public/
├── src/
│   ├── app/                 # 入口、全局 provider、应用路由和运行时组装
│   ├── components/
│   │   ├── layout/          # 桌面三栏和移动端 Sheet 导航
│   │   └── shared/          # 状态徽标、空状态、Markdown、详情面板等复用组件
│   ├── features/
│   │   ├── agents/          # Agent 目录、选择和任务提交
│   │   ├── sessions/        # session 与 Run 历史选择
│   │   ├── runs/            # Run 状态、最终结果和事件状态归并
│   │   ├── timeline/        # 事件时间线与折叠详情
│   │   └── artifacts/       # 仅元数据和安全引用展示
│   ├── domain/runtime/      # TypeScript 领域模型、事件归并和 selector
│   ├── gateways/            # RuntimeDataSource 接口及未来实现预留
│   ├── mocks/               # DemoRuntimeDataSource、演示 Run 与事件脚本
│   ├── styles/              # Tailwind theme token 与全局样式
│   └── test/                # 测试 setup 和可复用 fixtures
├── e2e/                     # Playwright 用户流与截图断言
├── package.json
├── vite.config.ts
├── tsconfig.json
└── playwright.config.ts
```

**Structure Decision**: `frontend/` 是唯一新增源码根。它不纳入 Maven 模块、不复用 `docs/dev-ops/nginx/html/index.html`，也不向 Java 模块写入静态页面。该目录使前端可以独立开发、测试、体验和部署；在未来后端契约落地后，仅在 `gateways/` 增加 HTTP/SSE 实现。
