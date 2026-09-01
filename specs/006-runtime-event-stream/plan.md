# Implementation Plan: Runtime Event Stream

**Branch**: `current workspace` | **Date**: 2026-07-24 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/006-runtime-event-stream/spec.md`

## Summary

建设独立的 Runtime Event v1 发布基础设施，将已经确认写入 ledger 的 Run、LLM、工具和 artifact 事实投影为面向前端的受控事件。实时事件通过新的 SSE 传输适配器交付，事件协议、顺序和安全边界与未来 replay 共用；旧 `AgentSessionStream`、`Printer` 和 `AgentResultWriter` 保持兼容，不被新协议反向污染。

首期交付完整事件而非 LLM token delta。当前 LLM runtime 明确不支持 `stream=true`，因此 `LLM_RESPONSE` 表示一次模型调用的已落账结果；后续 token 级流式能力须单独升级 LLM runtime，并在 v1 的扩展规则下新增事件类型。

## Technical Context

**Language/Version**: Java 17；前端 TypeScript 5.x（本变更仅以其既有 RuntimeEvent v1 类型为消费契约）

**Primary Dependencies**: Spring Boot 3.4.3、Spring MVC `ResponseBodyEmitter`、Fastjson2、Lombok、MyBatis；不新增传输或消息队列依赖

**Storage**: 已有 MySQL ledger（Run、LLM invocation、Tool invocation、Artifact）；本变更不新增展示事件表

**Testing**: JUnit 5 / Spring Boot Test；模块单测、SSE 适配器测试、现有 ReAct 集成验证

**Target Platform**: Spring Boot 服务端及现代浏览器 SSE 客户端

**Project Type**: 多模块 Java Web 服务；领域层负责事实与发布端口，case 层负责应用编排/传输适配，trigger 层负责 HTTP

**Performance Goals**: 单个 Run 内事件严格单调排序；正常发布不阻塞 Agent 主执行；每个客户端只保留有界的待发送状态；长运行连接持续发送独立心跳

**Constraints**: 必须事实先落账后发布；发布或客户端失败 fail-open；artifact payload 禁止正文、存储路径、storageRef/storageKey、下载/预览 URL；连接断开不伪造 Run 失败；终态每 Run 至多一个；不改变 LLM observation、memory 和 artifact 存储语义

**Scale/Scope**: 首期覆盖 ReAct 完整事实链路，其他策略声明能力完整度并保留兼容；不实现 replay HTTP API、前端真实数据源、用户取消 API、artifact 下载/预览和 token delta

## Constitution Check

| 原则 | 设计结论 | 状态 |
|---|---|---|
| Structured Fact First | 所有可回放事件均从已持久化 Run/LLM/Tool/Artifact 事实映射，不新增平行事实库。 | PASS |
| Clear Layer Boundaries | domain 定义事件模型、映射和发布端口；case 提供 Run 会话发布器与 SSE 适配；trigger 只暴露 HTTP。 | PASS |
| Protocol Before Convenience | 在接入实时 API 前固定 RuntimeEvent v1 envelope、受控 payload、SSE 帧和生命周期语义。 | PASS |
| Ledger and Memory Are First-Class | ledger 是事实来源；事件发布不写 memory、不注入 observation、不暴露 artifact 正文。 | PASS |
| Controlled Evolution Over One-Off Patches | 新旧流并列，事件类型可加字段可扩展，破坏性变更必须升 schemaVersion。 | PASS |

设计后复核：通过。唯一新增的运行态对象是有界的 per-run publisher/session，用于实时顺序和连接订阅；它不是事实存储，Run 结束或连接关闭后必须释放。

## Project Structure

### Documentation (this feature)

```text
specs/006-runtime-event-stream/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/runtime-event-v1.md
└── tasks.md
```

### Source Code (repository root)
<!--
  ACTION REQUIRED: Replace the placeholder tree below with the concrete layout
  for this feature. Delete unused options and expand the chosen structure with
  real paths (e.g., apps/admin, packages/something). The delivered plan must
  not include Option labels.
-->

```text
ai-agent-station-study-domain/
├── src/main/java/com/flocier/domain/agent/runtime/
│   ├── printer/                         # 现有兼容 Printer
│   └── event/                           # RuntimeEvent 模型、payload、映射和发布端口
├── src/main/java/com/flocier/domain/ledger/service/
│   └── ...                              # 事实成功写入的挂接边界
└── src/test/java/.../runtime/event/

ai-agent-station-study-case/
├── src/main/java/com/flocier/application/agent/runtimeevent/
│   ├── RuntimeEventPublisherSession      # run 范围 sequence 与订阅管理
│   ├── RuntimeEventStream                # 传输无关端口
│   └── ...
└── src/test/java/.../runtimeevent/

ai-agent-station-study-trigger/
├── src/main/java/com/flocier/trigger/http/
│   └── RuntimeEventController            # 新 v1 SSE 入口，旧 AiAgentController 不迁移
└── src/test/java/.../trigger/http/

frontend/src/domain/runtime/
└── types.ts                              # 既有 v1 消费契约，本变更只做兼容验证
```

**Structure Decision**: 沿用项目 DDD 分层，领域层不依赖 `ResponseBodyEmitter` 或 HTTP；case 层承载会话和传输适配；trigger 层构造 HTTP 响应并注册生命周期回调。前端维持 mock 数据源，作为协议兼容基准而非本次改造目标。

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| 无 | 无 | 无 |
