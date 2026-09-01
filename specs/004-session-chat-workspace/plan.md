# Implementation Plan: Session Chat Workspace

**Branch**: `004-session-chat-workspace` | **Date**: 2026-07-24 | **Spec**: [spec.md](spec.md)

**Input**: 将前端重构为以 Session 为单位的聊天式 Agent 工作区，Run 在同一消息流内连续呈现。

**Note**: This template is filled in by the `/speckit-plan` command; its definition describes the execution workflow.

## Summary

把当前以 Run 面板为中心的界面重构为聊天式 Session 工作区。左侧收纳会话列表和新建入口，主区域只呈现当前 Session 的连续消息流和输入框；Run、结构化事件与 artifact 继续作为可信事实来源，但被投影为用户可读的消息和可按需展开的活动步骤。右侧常驻事件详情将从桌面布局中删除。前端通过扩展 `RuntimeDataSource` 的会话能力和 Demo 数据实现多会话体验，未来后端适配须使用同一 DTO 边界。

## Technical Context

<!--
  ACTION REQUIRED: Replace the content in this section with the technical details
  for the project. The structure here is presented in advisory capacity to guide
  the iteration process.
-->

**Language/Version**: TypeScript 5.7、React 19、Vite 6

**Primary Dependencies**: React、Radix Dialog/Collapsible、Lucide、react-markdown + rehype-sanitize、Tailwind CSS

**Storage**: 演示会话仅存在前端 Demo 数据源内存中；生产数据仍由后端 ledger / replay / session 服务负责，前端不直读数据库或本地 artifact storage

**Testing**: Vitest、React Testing Library、Playwright

**Target Platform**: 现代桌面浏览器与 `390x844` 窄屏浏览器

**Project Type**: 独立前端单页工作台；本版本不实现 Java 后端接口

**Performance Goals**: 首屏会话导航和当前消息流在 Demo 数据下 1 秒内可交互；含 150 个活动步骤的会话保持稳定顺序和可滚动性

**Constraints**: 默认展示只使用受控会话/Run DTO；不解析日志文本；不展示本地路径、storage key、下载/预览 URL、artifact 正文或后端内部 ID；没有常驻右侧详情栏

**Scale/Scope**: 本次覆盖多 Session 导航、创建、连续消息流、实时/历史 Run 投影、活动步骤渐进展开、桌面收纳和移动 Sheet；不涉及认证、路由服务、后端改造或 artifact 内容访问

## Constitution Check

*GATE: 通过。Phase 1 设计后复核仍通过。*

- **结构化事实优先**：会话消息由 `Session`、`Run` 与结构化事件投影生成；不从日志字符串猜测关系。
- **分层边界清晰**：前端仅依赖 `RuntimeDataSource`，后端读取/回放能力通过未来适配层暴露；不直读数据库、本地 artifact storage 或写 ledger。
- **协议优先**：新增会话列表、创建和记录读取能力均在 [session-runtime-gateway.md](contracts/session-runtime-gateway.md) 定义；Demo 与将来 HTTP/SSE 适配使用同一契约。
- **Ledger / Memory 一等能力**：本改版不修改其事实保存与运行时注入语义；只改变面向用户的会话投影和浏览方式。
- **受控演进**：删除常驻 Run 检查器和 Run 级主视图属于体验层减法，不会破坏 Run/事件的现有事实关联或重放能力。

## Project Structure

### Documentation (this feature)

```text
specs/004-session-chat-workspace/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md        # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── contracts/           # Phase 1 output (/speckit-plan command)
└── tasks.md             # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)
<!--
  ACTION REQUIRED: Replace the placeholder tree below with the concrete layout
  for this feature. Delete unused options and expand the chosen structure with
  real paths (e.g., apps/admin, packages/something). The delivered plan must
  not include Option labels.
-->

```text
frontend/
├── src/
│   ├── app/                         # Runtime Provider、会话工作区组装
│   ├── domain/runtime/               # Session/Run/Event/Conversation 投影模型与 reducer
│   ├── gateways/                     # 唯一 RuntimeDataSource 会话数据边界
│   ├── mocks/                        # 多 Session Demo 数据和流式事件模拟
│   ├── features/conversation/        # 消息流、活动步骤和最终答复
│   ├── features/sessions/            # 新建会话、会话列表、会话导航
│   ├── features/agents/              # 收纳式消息输入和 Agent 选择
│   ├── components/layout/            # 可收起侧栏、移动 Sheet
│   └── styles/                       # 聊天式产品视觉系统
└── e2e/                              # 桌面/移动端用户工作流与截图
```

**Structure Decision**: 保持现有独立 `frontend/` 工作区和领域/数据源边界，不引入后端模块或前端直连。新增 `features/conversation/` 将运行事件投影为会话消息，避免把会话体验逻辑分散在 Run 面板组件中。

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| [e.g., 4th project] | [current need] | [why 3 projects insufficient] |
| [e.g., Repository pattern] | [specific problem] | [why direct DB access insufficient] |
