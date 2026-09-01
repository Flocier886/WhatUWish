# Implementation Plan: 实时运行输出工作台

**Branch**: `007-live-runtime-console` | **Date**: 2026-07-25 | **Spec**: [spec.md](./spec.md)

**Input**: `specs/007-live-runtime-console/spec.md`

## Summary

将现有 Runtime Event v1 的独立 SSE 入口正式接入前端运行工作台。前端默认使用真实 API 提交任务、消费 POST SSE、校验和归并七类事件，并将已到达内容通过受控呈现队列以自然稳定的节奏显示。后端仅补足前端建立 Run 所需的安全关联响应头，不改变 ledger、事件类型或 Replay 边界。

## Technical Context

**Language/Version**: 前端 TypeScript 5.7 / React 19 / Vite 6；后端 Java 21 / Spring Boot。

**Primary Dependencies**: React、Radix UI、lucide-react、react-markdown；Spring MVC `ResponseBodyEmitter`、Fastjson。新增实现不引入网络流式依赖包。

**Storage**: 实时显示状态仅驻留浏览器内存；后端继续使用既有 ledger / artifact 持久化。会话列表在本轮允许前端临时状态，不新增存储或 Replay 查询。

**Testing**: Vitest + Testing Library、Playwright；Maven 单元测试与 trigger/case 编译验证。

**Target Platform**: 现代桌面和移动浏览器；本地开发时前端 Vite 与后端 `8091` 端口联调。

**Project Type**: 现有 Java 分层后端与 TypeScript 单页 Web 应用。

**Performance Goals**: 后端事件到达后 250ms 内开始反映；前端按动画帧批量提交呈现更新，连续文本可在不超过 2 秒内完成 1,000 字符的平稳显示；避免每个字符触发独立滚动。

**Constraints**: 必须保留 Runtime Event v1 语义和 artifact 安全裁剪；不把 SSE 当作数据库读取替代；本轮不新增 Replay、下载、预览、token 级 LLM 事件或会话持久化 API。

**Scale/Scope**: 一个正式 Run API、七类既有事件、一个运行会话流与现有聊天工作台；覆盖桌面、390px 窄屏和异常状态。

## Constitution Check

### Phase 0 前检查

- **Structured Fact First**：通过。前端只消费 Runtime Event v1，呈现队列不修改也不持久化运行事实。
- **Clear Layer Boundaries**：通过。Controller 只负责 HTTP/SSE 响应关联信息；前端不读取 ledger 或 artifact storage；不改变 Python / Java 工具职责。
- **Protocol Before Convenience**：通过。POST SSE、响应关联头和事件解析边界记录在 [contracts/runtime-stream.md](./contracts/runtime-stream.md)。
- **Ledger and Memory Are First-Class**：通过。实时流是事实的展示投影，未引入绕过 ledger 的写入或 memory 注入。
- **Controlled Evolution Over One-Off Patches**：通过。引入通用 SSE 帧解析、可取消连接和呈现队列，不根据特定工具名猜测 JSON。
- **Testing and Verification**：通过。计划包含前端单元、组件、浏览器和后端编译验证；真实 ReAct 联调列入 quickstart。

### Phase 1 后复核

设计产物没有引入新的持久化模型、旁路日志协议或前端直连内部存储。通过。

## Project Structure

### Documentation (this feature)

```text
specs/007-live-runtime-console/
|- spec.md
|- plan.md
|- research.md
|- data-model.md
|- quickstart.md
|- contracts/
|  `- runtime-stream.md
`- checklists/
   `- requirements.md
```

### Source Code (repository root)

```text
ai-agent-station-study-trigger/
`- src/main/java/com/flocier/trigger/http/RuntimeEventController.java

frontend/
|- src/app/RuntimeProvider.tsx
|- src/domain/runtime/
|  |- types.ts
|  |- event-reducer.ts
|  `- presentation-queue.ts
|- src/gateways/
|  |- RuntimeDataSource.ts
|  `- RuntimeEventApiDataSource.ts
|- src/features/conversation/
|  |- ConversationStream.tsx
|  `- useFollowLatestOutput.ts
|- src/features/timeline/
|  `- event-presentation.tsx
|- src/styles/index.css
|- src/mocks/
`- e2e/
```

**Structure Decision**: 采用现有 Java trigger + React 前端结构。新增内容归入既有 runtime domain、gateway 和 conversation feature，而不是新建平行的“printer”前端子系统。

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| 无 | 不适用 | 不适用 |
