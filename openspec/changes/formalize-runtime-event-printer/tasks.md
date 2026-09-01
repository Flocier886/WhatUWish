## 1. 领域协议与安全映射

- [x] 1.1 在 domain runtime 中定义 RuntimeEvent v1、事件类型及各事件的不可变 payload 模型，并校验必要关联字段。
- [x] 1.2 实现由 Run、LLM、Tool 和 Artifact ledger 实体到 RuntimeEvent payload 的显式映射器，覆盖 observation、错误信息和 artifact 白名单。
- [x] 1.3 定义传输无关的 RuntimeEventPublisher 端口及 fail-open 发布边界，禁止 legacy Printer 和自由对象直接进入新协议。
- [x] 1.4 让 artifact recorder 返回已成功持久化的 artifact 实体，并补充单项记录失败不发布事件的语义。

## 2. 事实发布挂接

- [x] 2.1 在 Run 生命周期写入成功后发布 RUN_STARTED、RUN_COMPLETED 或 RUN_FAILED，保证正式终态而非 legacy 完成消息决定事件终态。
- [x] 2.2 在 LLM / ToolAsk invocation ledger 写入成功后发布 LLM_RESPONSE，保持当前非 token 流式语义。
- [x] 2.3 在 Tool invocation ledger 成功写入后发布 TOOL_RESULT，并在对应 artifact 真正落账后发布 ARTIFACT_CREATED。
- [x] 2.4 将 ReAct 的旧 Printer 运行态信息以受控 RUN_STATUS 适配到新端口，避免直接桥接旧 tool/result/complete payload。

## 3. 应用级发布会话与 SSE 传输

- [x] 3.1 实现按 runId 管理的 RuntimeEventSessionRegistry、原子 sequence、eventId、终态保护和订阅广播。
- [x] 3.2 实现标准 SSE RuntimeEventStream 适配器，发送 id/event/data 帧并隔离单订阅失败。
- [x] 3.3 实现 heartbeat、completion、timeout、error 的幂等订阅关闭与资源清理，不以断连伪造 Run 失败。
- [x] 3.4 新增 v1 SSE HTTP 入口和应用编排，保留 `/api/v1/agent/auto_agent` 的 legacy 行为不变。

## 4. 验证与兼容回归

- [x] 4.1 编写 domain 单测，覆盖 envelope、payload 映射、artifact 脱敏、sequence、终态保护和发布 fail-open。
- [ ] 4.2 编写 case/trigger 测试，覆盖 SSE 帧、心跳、断连幂等关闭、多个订阅及 legacy 输出隔离。
- [ ] 4.3 运行受影响 Maven 模块测试和代表性 ReAct + 工具 + artifact 集成验证，记录外部依赖导致的任何不可执行项。
- [x] 4.4 对照 `frontend/src/domain/runtime/types.ts` 和 reducer 检查协议兼容性，并在变更文档中记录验证结果。
