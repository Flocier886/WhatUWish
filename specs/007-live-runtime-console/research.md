# 研究记录：实时运行输出工作台

## 决策 1：使用原生 `fetch` 可读流解析 POST SSE

**Decision**：前端以 `fetch` 发起 `POST /api/v1/runtime-events/run`，使用响应体的 `ReadableStream` 和 `TextDecoder` 解析 SSE 帧；解析器只接受 `runtime-event` 数据帧，忽略注释型 heartbeat。

**Rationale**：既有运行入口需要任务 JSON 请求体。浏览器原生 `EventSource` 只支持 GET，无法直接消费该入口；原生 fetch 同时提供请求体、响应状态、取消信号与流式读取，项目无需为这一条连接引入第三方依赖。

**Alternatives considered**：

- `EventSource`：不满足 POST 请求体要求。
- `@microsoft/fetch-event-source`：可用，但当前项目不存在该依赖；本次所需的重连、页面可见性等扩展行为并不适合“提交任务即开始一条不可重放的 Run”这一语义，增加依赖不能解决核心问题。
- WebSocket：现有正式协议已经是有 heartbeat、终态和 sequence 的单向 SSE；改为 WebSocket 会扩大后端边界且无本轮收益。

## 决策 2：通过响应头在流开始时交付 Run 关联信息

**Decision**：`RuntimeEventController` 在写出 SSE 流前设置 `X-Run-Id` 与 `X-Request-Id`，并通过 CORS expose headers 对浏览器可见。

**Rationale**：后端在进入执行前已生成两个标识。前端读取响应头即可先创建 Run 状态，再开始读取已缓冲或后续到达的事件，消除首个 `RUN_STARTED` 早于 reducer 建档造成的竞态。

**Alternatives considered**：

- 以首个事件反推 Run：首次渲染较晚，且首个事件处理与页面建档竞争。
- 让客户端指定 Run ID：会把运行标识权交给客户端，且不如服务器预分配再告知客户端清晰。
- 拆成“创建 Run + 订阅 Run”两个 API：会扩大本轮 API 面和断线语义，适合未来 Replay/重连阶段，不是当前最小闭环。

## 决策 3：文本采用受控呈现队列，而非伪造 token 流

**Decision**：Runtime Event 到达后立即进入 reducer；`LLM_RESPONSE.text` 在会话视图由呈现队列按动画帧、固定最大批量渐进显示，活动事件保留完整事实但以短暂的进行中状态淡入。终态、失败和用户主动回看时队列可立即 flush 或停止自动跟随。

**Rationale**：当前 `LLM_RESPONSE` 是完整响应事件，前端不能诚实地声称在逐 token 接收模型输出。呈现队列仅改变“已收到文本的可视节奏”，不会新增内容、修改事件或妨碍后续 replay。

**Alternatives considered**：

- 直接一次性渲染全文：实现简单，但大段内容突现且频繁事件时滚动体验生硬。
- 每字符 setState：会造成过多 React 渲染、滚动抖动和设备差异。
- 现在新增 `TEXT_DELTA`：这会改变 Runtime Event 协议和 LLM 主链路，应在单独版本进行。

## 决策 4：自动跟随只服务正在观看最新输出的用户

**Decision**：会话滚动容器根据“距底部阈值”判断用户是否停留在最新输出。仅在该状态为真时，以 animation frame 合并滚动到最新内容；用户离开底部后显示“返回最新”控制，不强制滚动。

**Rationale**：自然的流式体验来自持续感与阅读控制感，不是无条件把用户拉回底部。

**Alternatives considered**：

- 永远滚动到底部：会打断用户检查工具详情或旧结果。
- 永不自动滚动：运行时用户难以察觉新信息。

## 决策 5：按事件语义和内容形态渲染，不以工具名分支

**Decision**：前端为运行状态、模型内容、工具活动、artifact 引用、成功终态和失败终态建立统一 Renderer 规则。工具结果使用 `toolName` 作为文案，而不是用工具名猜测 observation 的 JSON 内部结构。

**Rationale**：当前协议只承诺通用工具结果。该设计既能为不同工具呈现有层级的信息，也不会提前把前端绑定到某个工具的私有返回格式。

**Alternatives considered**：

- 工具名硬编码特化：未来若工具具备稳定 `presentation` 契约，可以以适配器加入；当前会造成脆弱耦合。
- 所有事件使用同一日志行：不能满足用户对可理解、丰富但不杂乱的展示要求。
