## 1. 现状审计与契约确认

- [x] 1.1 审计 Java `DeepSearchTool`、HTTP/SSE client、终态结果模型、工具注册与同步包装入口，确认切换到专属流式消费后可删除的重复正式入口、注册和配置。
- [x] 1.2 审计 `LedgerRecordingService`、`tool_invocation_ledger`、`ArtifactRuntimeCollector`、`artifact_ledger`、事务边界与现有 artifact 幂等登记/关联机制，明确可复用的 domain/application 接口。
- [x] 1.3 审计 `AutoAgentExecuteResultEntity`、`AgentContext.resultWriter`、`ResponseBodyEmitter`、Execution Ledger Read / Replay 服务及调用入口，确认 Runtime SSE 的提交后发布接入点；本变更不增加专属 Replay 或前端 API。
- [x] 1.4 对照 Python DeepSearch SSE 协议和测试，冻结本阶段 Java 支持的 `schemaVersion`、事件字段、phase/status 枚举、artifact 描述符最小字段、数据白名单、长度上限和序号/重连语义；将缺失或不兼容点记录为明确实现决策。

## 2. 数据库与持久化模型

- [x] 2.1 新增数据库迁移，创建 `runtime_event_ledger`：归属标识、调用内序号、上游事件身份、事件类型、阶段、状态、发生/记录时间、受控消息、展示载荷版本/JSON、artifact 关联和受控错误字段。
- [x] 2.2 在 `runtime_event_ledger` 迁移中增加 `(tool_invocation_id, sequence)` 和 `(tool_invocation_id, upstream_event_id)` 唯一约束、按调用/运行读取索引及必要外键；为新表、字段、索引和外键逐项补充准确中文 `COMMENT`。
- [x] 2.3 新增数据库迁移，创建与 `tool_invocation_ledger` 一对一的 `deep_search_execution`，包含查询、研究模式、状态、终态摘要、报告 artifact、最后消费位置、受控错误、协议版本、生命周期时间和并发控制版本；为新对象逐项补充准确中文 `COMMENT`。
- [x] 2.4 实现两个表对应的实体、Mapper、Repository 与必要的值对象/枚举，保持运行事件通用、DeepSearch 执行专属，且不为动态阶段新增 `stages_json` 权威字段。
- [x] 2.5 实现运行事件的受控按调用顺序读取接口，并验证其仅返回已提交事实以及既有 artifact 账本引用，不读取 artifact storage 正文。

## 3. 运行事实事务服务

- [x] 3.1 实现通用运行事实追加服务：在一个事务内插入事件事实、执行唯一约束/幂等判断，并向调用方返回“新写入、重复、冲突/协议失败”等受控结果。
- [x] 3.2 实现 DeepSearch 专属执行记录的创建、乐观并发更新和终态收口服务，使其同一事务内推进 `status`、`last_sequence`、`last_event_id`、时间戳、终态摘要、报告 artifact 与受控失败信息。
- [x] 3.3 实现严格顺序校验：正整数序号、重复事件不重写不重发、冲突身份/载荷和序号倒退收口为受控协议失败；根据已确认的 Python 协议处理允许或不允许的序号缺口。
- [x] 3.4 复用既有 artifact 登记/去重能力实现“先登记 artifact、再关联运行事实与 DeepSearch 执行投影”的事务路径；登记、追加或投影更新任一失败时不得产生成功发布。
- [x] 3.5 在事务提交后才调用 Runtime SSE 发布入口；发布异常不得回滚已提交事实，并确保重复上游事件不会重复发布。

## 4. DeepSearch Python SSE 专属接入

- [x] 4.1 为 Python DeepSearch SSE 增加专属协议模型和 mapper，校验 `schemaVersion`、`eventId`、`executionId`、`sequence`、`phase`、`status`、`occurredAt`、受控摘要和数据白名单，并拒绝长文本与敏感字段。
- [x] 4.2 将 `DeepSearchTool` 的流式执行接入专属 consumer：预创建工具调用与 `deep_search_execution`，逐条映射、持久化并在提交后发布运行事件，最后处理 Python 终态结果。
- [x] 4.3 将 `artifact_created`、完成、部分完成、失败、断流和协议错误接入专属终态处理，确保终态状态、结束时间、artifact 关联与事件事实一致。
- [x] 4.4 清理被该专属流式链路替代的 DeepSearch 同步包装、重复 registry 或配置，避免维护两条正式执行入口；不得把 DeepSearch 阶段逻辑塞入通用 `PythonToolAdapter`、`DefaultToolRunner` 或默认 Replay projector。

## 5. ReAct observation 与内容边界

- [x] 5.1 实现 DeepSearch 终态 observation formatter：仅在终态生成一次，包含受控结论摘要、可用来源/证据统计、限制和 `artifact_read` 指引，并绑定当前 `tool_invocation_id`。
- [x] 5.2 将最终 observation 写入既有通用工具调用总账的 observation 字段，同时保持 `response_payload_json` 为既有单一 v2 终态 payload，不写入进度、长文本、原始 SSE 或前端专属字段。
- [x] 5.3 验证 progress、artifact 创建过程、网页全文、完整报告、完整证据、prompt、原始模型响应、token、密钥、绝对路径和原始 HTTP body 不进入 ReAct 上下文、运行事实受控载荷、Runtime SSE 或默认 Replay。

## 6. 测试与真实验收

- [x] 6.1 为运行事实追加服务补充单元测试：正常追加、重复 `upstream_event_id`、序号冲突/倒退、受控 payload 白名单、稳定顺序读取和提交后发布顺序。
- [x] 6.2 为 DeepSearch 专属执行与 artifact 事务补充集成测试：一对一约束、状态推进、`artifact_created` 先登记再关联、事务失败不发布、发布失败不回滚和终态一致性。
- [x] 6.3 为 Python SSE mapper 与 `DeepSearchTool` 补充定向测试：支持事件映射、不兼容版本、非法字段、断流、失败、完成和部分完成；断言原始长/敏感内容不泄露。
- [x] 6.4 执行受影响 Java 模块的测试与数据库迁移验证，并运行 Python DeepSearch 全量测试基线；修复本变更引入的回归。
- [x] 6.5 在已连接的真实中间件环境执行至少一次真实 ReAct DeepSearch：验证阶段事件按序持久化、artifact 即时关联、终态 observation 可支持下一步决策、Runtime SSE 仅在提交后发布，且历史事实可被读取。
- [x] 6.6 对变更运行静态检查（包括 `git diff --check`）并复核本变更未实现 DeepSearch 专属 Replay/UI、artifact 预览下载 API 或对 `tool_invocation_ledger` 的非必要字段扩张。
