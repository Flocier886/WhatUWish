# Implementation Plan: AI Chat UI Refresh

**Branch**: `005-ai-chat-ui-refresh` | **Date**: 2026-07-24 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/005-ai-chat-ui-refresh/spec.md`

## Summary

本次变更在不扩展后端协议、不改 ledger/memory/artifact 语义的前提下，重做现有前端的 AI 对话 UI。核心策略是保留当前已被用户认可的“左侧会话导航 + 主对话区域 + 可收缩侧栏”架构，参考 ChatGPT、Manus、元宝、DeepSeek、豆包等应用的共同视觉规律，升级空状态、侧栏、输入区、对话消息和响应式表现。

## Technical Context

**Language/Version**: TypeScript 5.7、React 19、Vite 6

**Primary Dependencies**: React、lucide-react、react-markdown、remark-gfm、rehype-sanitize、Tailwind CSS Vite 插件；本次不新增依赖

**Storage**: N/A；仅消费现有前端 runtime state、session summary、run events、artifact references

**Testing**: Vitest、React Testing Library、Playwright；本次至少运行前端 build，必要时运行相关单测

**Target Platform**: Web browser，桌面优先，同时保留移动/窄屏可用性

**Project Type**: Web application frontend

**Performance Goals**: 首屏空状态与输入区在常规本地开发环境中即时可见；常规历史会话列表和消息流不产生明显卡顿

**Constraints**:

- 不新增后端 API、SSE 事件或数据库访问。
- 不读取本地 artifact storage，不把 artifact 正文塞入前端默认展示。
- 不复制第三方产品的专有 logo 或品牌资产，只抽象共同布局与视觉语言。
- 继续使用结构化 DTO / runtime events 作为 UI 数据来源。
- 保持改动轻量，优先改造现有组件与样式。

**Scale/Scope**: 覆盖一个 React/Vite 前端应用的主 shell、会话侧栏、空状态、输入区、对话流、运行活动展示和响应式样式。

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **Structured Fact First**: PASS。UI 只消费现有结构化状态与事件，不以日志文本或数据库查询作为展示协议。
- **Clear Layer Boundaries**: PASS。本次仅触达 `frontend/` 和本 feature 文档，不改 Java 主链路、Python 工具、ledger、memory、artifact 存储语义。
- **Protocol Before Convenience**: PASS。不新增隐式字符串协议；输入区和对话流仍走现有 command/state/event 模型。
- **Ledger and Memory Are First-Class**: PASS。不会为了展示改变 ledger/memory/replay 语义；artifact 仅展示引用摘要。
- **Controlled Evolution Over One-Off Patches**: PASS。以设计 token 和现有组件重塑视觉，避免一次性硬编码页面。
- **Documentation Language**: PASS。本 feature 文档使用简体中文，技术标识保留英文。

## Project Structure

### Documentation (this feature)

```text
specs/005-ai-chat-ui-refresh/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   └── ui-contract.md
├── checklists/
│   └── requirements.md
└── tasks.md
```

### Source Code (repository root)

```text
frontend/
├── src/
│   ├── app/
│   │   ├── App.tsx
│   │   └── useRuntimeConsole.ts
│   ├── components/
│   │   └── layout/
│   ├── features/
│   │   ├── agents/
│   │   │   └── TaskComposer.tsx
│   │   ├── conversation/
│   │   │   └── ConversationStream.tsx
│   │   └── sessions/
│   │       └── SessionSidebar.tsx
│   └── styles/
│       ├── index.css
│       └── theme.css
├── package.json
└── vite.config.ts
```

**Structure Decision**: 本次选择“前端局部 UI refresh”结构，只改造现有主入口、侧栏、输入区、对话流和样式文件。不新增页面路由、不新增全局状态对象、不引入设计系统包。

## Phase 0: Research

见 [research.md](./research.md)。

## Phase 1: Design & Contracts

- 数据/界面模型：见 [data-model.md](./data-model.md)
- UI 合同：见 [contracts/ui-contract.md](./contracts/ui-contract.md)
- 验收指南：见 [quickstart.md](./quickstart.md)

## Constitution Check - Post Design

- **Structured Fact First**: PASS。设计中的所有会话、消息、活动、artifact 展示均来自已有结构化前端 state。
- **Clear Layer Boundaries**: PASS。contracts 明确禁止前端直接访问数据库、本地 artifact storage 或日志文本。
- **Protocol Before Convenience**: PASS。UI 合同描述的是现有前端输入/状态呈现，不引入新后端协议。
- **Controlled Evolution**: PASS。任务优先复用现有组件，并通过 CSS token 改善整体质感。

## Complexity Tracking

无宪章违规，无需复杂度豁免。
