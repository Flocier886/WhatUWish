## Why

当前 ReAct 对同一轮模型返回的多个 Tool Call 采用严格串行执行，导致彼此独立的检索、读取或远程工具调用被前一个长任务阻塞。直接将循环改为线程池会破坏 Agent observation 的确定性顺序，并使并发提交的 Ledger、Artifact 与 Live SSE 事件缺少明确的批次生命周期与发送顺序保障。

隔壁 master 已验证“同轮并发执行、按原调用顺序收敛”的模式。本阶段在不按工具名猜测依赖、不改变 Rich Tool 专属职责的前提下，为当前 ReAct 建立可控的独立调用并发能力。

## What Changes

- 为单次 ReAct 思考返回的多个 Tool Call 建立通用批次执行生命周期：固定原始 `dispatchOrder`、为每个调用建立稳定 invocation 身份、先发布运行中投影、并发执行、再按模型原始顺序收敛 LLM 可见 observation 与运行内 memory。
- 将普通 Tool 与 Rich Tool 的调用预备和实际执行收敛到同一个 Tool Runner 批次边界；不在 `ReActAgent`、`DefaultToolRunner` 或前端以工具名称添加白名单、黑名单或 Rich Tool 特判。
- 强化单 Run Runtime Event 发布的串行语义，保证去重、sequence 分配和 SSE subscriber 广播遵循同一发布顺序；允许不同工具的过程事实按真实完成时间交错。
- 在 Runtime Event 工具 payload 和前端 Runtime Operation 中传递并消费可选 `dispatchOrder`，使 Live 视图与 History Replay 都按模型原始调用顺序排列操作卡片，而阶段仍在各自 invocation 内独立排序。
- 保持 provider 的 `parallelToolCalls` 默认关闭；本阶段先交付可验证的执行与展示基础，模型侧是否开启并行返回作为验收后的显式配置决策，不随本次自动放开。
- 为普通工具、Rich Tool、Artifact、Ledger、Live SSE、Replay 和前端 operation 增加定向并发回归；DeepSearch 同范围重复请求的 single-flight 只记录为 Rich Tool 自身后续边界，不污染公共批次调度器。

## Capabilities

### New Capabilities

- `parallel-react-tool-execution`: 定义 ReAct 单轮独立 Tool Call 的稳定批次生命周期、并发执行、原序 observation 收敛与公共边界。

### Modified Capabilities

- `006-runtime-event-stream`: 补充同一 Run 存在并发事实提交时的单 Run 有序发布、稳定调用排序字段与 SSE 发送语义。
- `007-live-runtime-console`: 补充同轮工具并发时按 dispatchOrder 稳定展示 operation、按 invocation 隔离过程阶段和交错事件的前端行为。

## Impact

- Java Domain：`ReActAgent`、`ToolRunner` / 普通与 Rich Tool 生命周期边界、Tool Invocation 账本和运行事件映射。
- Java Case：`RuntimeEventSessionRegistry` 的单 Run 发布序列化与回归测试。
- Frontend：Runtime Event 类型、operation 投影与工具活动列表的稳定排序；不引入按工具名判断的 renderer。
- Ledger / Artifact：继续复用既有 invocation、artifact source 和 Replay 关联模型，不新增平行账本、消息队列或动态阶段权威字段。
- LLM Provider：本阶段不修改默认并行 Tool Call 开关，不新增依赖、不下载包、不改变 Python Rich Tool 主流程。
