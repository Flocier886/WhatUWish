## Why

第三阶段已经把 DeepSearch 的过程事实安全地持久化到 `runtime_event_ledger`，并在提交后发布 `TOOL_PROGRESS`；但当前 Live SSE 消费端拒绝该事件，历史 Replay 也未读取这些事实。因此用户既看不到实时的来源、抓取和证据处理过程，也无法在同一 Run 的历史中回看它们，Live 与 History 没有形成同一份权威展示事实的闭环。

现在进入前端和运行输出阶段，需要在已有受控 presentation 契约之上完成可恢复的传输、回放和首批 DeepSearch 展示，而不是让前端解析 Python 原始 SSE、数据库 JSON 或日志文本。

## What Changes

- 将已持久化的 DeepSearch `runtime_event_ledger` 过程事实投影为 History Replay 中的 `TOOL_PROGRESS`，使 Live SSE 与 History Replay 交付相同的 `presentation.kind`、`presentation.schemaVersion` 和受控 `presentation.data`。
- 为 Rich Tool Progress 定义稳定的持久化事件身份和客户端去重规则；避免前端把 registry 生成的临时 UUID 与历史构造 ID 视为两条事实。
- 定义 Run 内普通 LLM / Tool / Artifact 事件与 Rich Tool Progress 的确定性合并和排序规则；保持过程事实的真实顺序，不把一个工具调用错误压缩为一个终态 `TOOL_RESULT`。
- 扩展 Runtime SSE / Replay DTO 和 TypeScript 事件模型，使其正式接纳 `TOOL_PROGRESS`，并只传输后端拥有的受控展示投影。
- 实现 DeepSearch 首批 presentation renderer，展示候选来源、选源理由、抓取结果、受限证据、artifact 引用和最终研究摘要；前端按 `presentation.kind` / schema 渲染，不按工具名猜测任意 JSON。
- 为 SSE 非终态断开增加基于 History Replay 的回补：重新读取已提交事实，去重后恢复已知过程和终态；不承诺本阶段新增“同一运行中的 SSE 无缝续订”协议。
- 补强 DeepSearch 来源链路所需的受控 provenance 字段，使候选来源、选中来源、抓取结果和 evidence 能够在展示中可靠关联。
- **BREAKING** Runtime Event 前后端协议新增正式 `TOOL_PROGRESS` 类型及其稳定事实标识；旧前端消费者若把事件类型视为封闭集合，必须同步升级。

## Capabilities

### New Capabilities

- `deepsearch-runtime-replay`: 将已提交的 DeepSearch 过程事实按工具调用读取、验证、投影，并与 Run 的既有 Replay 时间线确定性合并。
- `runtime-progress-event-contract`: 为 Rich Tool Progress 建立 Live SSE 与 History Replay 共用的稳定身份、顺序、DTO 和去重契约。
- `deepsearch-progress-presentation`: 按版本化 presentation 契约在前端展示 DeepSearch 的来源、抓取、证据、artifact 和完成结果。
- `runtime-history-recovery`: 在 Live SSE 非终态断开时，以后端 History Replay 回补持久化运行事实并保持客户端状态一致。

### Modified Capabilities

- 无既有主规格；本变更以新增规格正式化已完成的 Runtime Progress 持久化能力的读取、传输和展示行为。

## Impact

- 后端影响 `ExecutionLedgerReadService`、`RuntimeHistoryQueryService`、Replay 投影与映射、`RuntimeEvent` / `ToolProgressPayload`、Runtime SSE registry 和对应单元测试。
- 前端影响 Runtime Event API 数据源、类型守卫、reducer、运行过程摘要、时间线和详情面板；不允许直接查询数据库或读取 artifact storage。
- 可能调整 `runtime_event_ledger` 的读取索引或稳定事件标识映射，但不新增来源、抓取或证据专属业务表，也不迁移既有过程记录。
- 依赖已完成的 `persist-deepsearch-runtime-progress` 与 `enrich-deepsearch-runtime-presentation` 变更；不改 Python 研究工作流、LLM observation / ReAct context、artifact 正文预览下载、OSS、报告工具或 Java 多工具并发。
