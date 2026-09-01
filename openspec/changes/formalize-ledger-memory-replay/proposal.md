## Why

当前 Ledger 已完成完整 LLM/tool 事实持久化与 Artifact runtime 闭环，但跨 run 的 memory 仍是平铺摘要投影，无法稳定表达“哪次 LLM 决策发起了哪些工具、工具返回了什么、生成了哪些产物”。同时，项目只能查询原始账本，尚不能将历史 run 投影为稳定、有序、可供后续前端和调试系统消费的回放事件。

隔壁 master 已证明 session history、工具调用关联、类型化回放投影和历史/实时事件同构是成熟方向；本项目需要在保留更完整原始事实载荷优势的前提下，补齐这套正式读取与投影能力，作为本轮 Ledger 优化的收尾。

## What Changes

- 建立 Run、LLM invocation、Tool invocation、Artifact 之间可重建的关联读取模型；新产生的 tool invocation 必须能稳定归属到触发它的 LLM invocation，历史无法精确关联的数据必须显式走受控降级，而不能伪造关系。
- 将现有 Ledger Memory V1 升级为结构化 session history memory：以历史执行结构为候选来源，区分 run 结论、LLM cycle、工具 observation、失败信息和真实 artifact 引用，并在固定预算内选择可注入内容。
- 统一当前 run 工作记忆、Redis 短期记忆与 Ledger session memory 的职责：Ledger 保持完整事实来源，memory/context 只保存或注入经筛选的预算化内容；不将完整 artifact 文件正文或完整 invocation payload 无限制写进 prompt。
- 让 artifact memory 向 LLM 提供稳定 artifact 标识、用途摘要和按需读取线索，避免只显示文件名而无法定位可复用产物。
- 新增 session/run 历史回放服务，将账本事实投影为稳定、有序的通用回放事件，至少覆盖 LLM 响应、工具调用、工具 observation、artifact 和最终结论/失败兜底。
- 新增通用工具回放投影器和为未来 rich tool 预留注册扩展点；本次不提前创建没有真实业务工具支撑的专用输出表或空 projector。
- 统一历史回放与未来实时展示的事件契约，作为下一版本前端数据同步展示的后端基础；本次不开发前端页面、Controller 或 SSE/WebSocket 产品交互。
- 补齐 memory 注入、关联关系、回放顺序、历史降级、artifact 可发现性和真实 ReAct 跨 run 行为的测试。

## Capabilities

### New Capabilities

- `ledger-execution-association-query`：建立并读取 run、LLM、tool、artifact 的可靠关联与批量聚合视图，为 memory 和 replay 提供同一事实读取基础。
- `structured-session-memory`：从完整 Ledger 事实、Redis 短期会话记忆和真实 artifact 引用构建受预算控制的 session memory，并注入正式 Agent 执行入口。
- `execution-history-replay`：将 session/run 的账本事实投影为稳定的历史回放事件，支持通用工具、artifact、最终结论和受控降级，并为 rich tool 扩展保留注册边界。

### Modified Capabilities

- 无。`openspec/specs/` 当前没有已同步的主规格；本次以新增规格建立正式行为契约。

## Impact

- 领域与基础设施：Ledger 实体/表、repository、MyBatis 映射、`LedgerQueryService`、`LedgerFactService`、`LedgerMemoryExtractor`、`MemoryFacade`、ReAct/Workflow 执行入口。
- 运行时：`AgentContext`、ReAct prompt 变量、artifact read 线索、工具执行记录和回放事件模型。
- 数据库：可能为 tool invocation 增加 LLM invocation 关联字段、索引及兼容历史数据的迁移；不删除现有完整 payload 字段。
- 测试：memory 单元与注入测试、关联查询/历史兼容测试、回放 projector 测试、真实 ReAct 跨 run 测试。
- 明确不在本次范围：独立长期语义记忆与 RAG、用户偏好自动学习、对象存储迁移、生产级归档/合规治理、rich tool 的预置专表、前端页面和实时传输接口。
