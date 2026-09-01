## Context

当前 LLM 与工具调用账本只有 `request_summary`、`response_summary` 等预览字段。`LedgerRecordingService` 对这些字段调用 `shorten(...)`，LLM 的完整 messages/response 没有正式保存，工具完整事实仅零散存在于没有明确契约的 `ext_json`。这不满足 ledger 作为历史事实、调试与回放来源的职责，也会污染后续 memory 的事实来源。

项目同时需要控制 LLM prompt、日志与前端预览的长度，但这些运行时预算不能反向截断持久化原文。现有 MySQL、MyBatis、领域实体和内存仓储均已具备 invocation ledger 的基础结构；本变更需要跨这些层扩展，并兼容已有历史行。

## Goals / Non-Goals

**Goals:**

- 为每条 LLM invocation 和 tool invocation 保存完整、可序列化、可查询的事实载荷。
- 保留 `request_summary`、`response_summary` 的预览职责和已有长度控制，不让其成为唯一事实来源。
- 为 LLM 载荷建立不依赖截断摘要的稳定幂等计算，避免长请求被错误合并。
- 让后续回放、调试和 memory 提取能明确区分“完整事实存在”与“历史记录缺少完整事实”。
- 用大文本回归测试覆盖 MySQL 映射与内存仓储语义。

**Non-Goals:**

- 不实现 memory 的写入、检索或 prompt 注入策略。
- 不改变当前 ReAct 的 tool observation、消息构造或上下文预算。
- 不把 artifact 文件正文写入 invocation ledger；artifact 仍只保存可寻址对象与元数据。
- 不尝试从历史截断摘要恢复不存在的原始内容。
- 不在本变更新增前端、下载或 SSE 接口。

## Decisions

### 决策：使用两组版本化完整 JSON 载荷，而不是扩张摘要列或仅依赖 ext

`llm_invocation_ledger` 与 `tool_invocation_ledger` 分别增加 `request_payload_json`、`response_payload_json` 两个 `LONGTEXT NULL` 字段。对应领域实体与 PO 使用同名字段；每个 JSON 根对象必须带 `schemaVersion: 1`。

- LLM request payload 保存完整 messages（含 role、content、tool calls、tool call id 和必要 metadata）、model 与调用参数；response payload 保存完整 text/thought、finish reason、usage、provider/model、metadata 和错误事实。
- Tool request payload 保存完整 arguments、request metadata、tool 名称/call id、step 与关联上下文标识；response payload 保存完整 outputText、llmObservation、structuredOutput、ledgerFacts、artifactRefs、attributes、状态、错误和时间事实。
- `ext_json` 继续作为可扩展附属信息，不能作为完整请求或完整响应的唯一存储位置。

选择显式的双载荷列而不是单个万能 `fact_json`，是为了让调用方向、查询语义和后续分表/脱敏策略明确；选择 JSON 字符串而不是为每个嵌套字段建立子表，是为了先完整保留 runtime 协议并避免在当前阶段制造高耦合表结构。`schemaVersion` 为协议演进提供边界。

备选方案：仅将完整数据塞入 `ext_json`。拒绝，因为 `ext_json` 没有稳定的事实契约，且现有代码可随意增删键，无法支撑可靠回放与 memory。

### 决策：摘要始终由完整事实独立派生，但只用于预览

记录调用时先构造完整 payload，再从同一来源生成有限长度的 `requestSummary`、`responseSummary`。摘要字段允许保持既有字符上限；完整 payload 禁止使用 `shorten(...)`、`clip_text(...)` 或展示预算策略。

查询/回放 API 必须返回完整 payload 原文或其结构化反序列化结果。列表、日志和 prompt 注入的调用方必须显式选择摘要或自己的预算化投影，不能通过修改 ledger payload 控制长度。

### 决策：LLM 幂等键基于完整调用身份或完整载荷摘要

LLM 的幂等键不得继续包含经截断的 `buildMessageSummary(request)`。优先使用 provider 返回或运行时提供的 `llmCallId`；缺失时，对 canonical 的完整 request payload 与调用范围（run/request/scene/step）计算固定长度 SHA-256 摘要。键的存储格式必须受数据库列长度约束。

这样可保证两个仅在第 300 字之后不同的请求不会因相同摘要被合并；同时避免把大请求直接写入 `idempotency_key`。

### 决策：历史记录显式标识事实载荷缺失

数据库迁移为新增列，既有行的 payload 字段保持 `NULL`。查询层不得把历史 summary 或 ext 伪装成完整事实；需要时返回“完整事实不可用”的状态或空载荷。新的记录必须写入两个完整载荷字段，即使某一方向没有业务内容，也写入带版本和明确空值的有效 JSON。

### 决策：采用可重复执行的增量 SQL，并保持仓储双实现一致

在 `docs/sql` 添加面向现有 MySQL 的增量脚本，使用 `LONGTEXT` 容纳大 JSON。MySQL 仓储、MyBatis resultMap/insert、PO/实体、内存仓储和查询服务必须同步修改。没有数据库迁移框架时，SQL 文件是部署前置条件；测试环境需能验证真实 mapper 的写入与读取。

## Risks / Trade-offs

- [数据库空间和 IO 增长] → 完整 payload 只用于 invocation 事实，不复制 artifact 正文；保留摘要供常见列表查询使用，并在后续生命周期治理中制定保留期与归档策略。
- [JSON 协议演进] → 每个 payload 使用 `schemaVersion`，序列化和反序列化集中在 ledger 服务/适配层，未知字段不影响读取已有事实。
- [敏感信息持久化范围扩大] → 复用现有 ledger 的访问控制边界；实施时明确 payload 不记录运行时无关的密钥、认证头或环境变量，并为后续脱敏/权限治理留出独立任务。
- [历史记录不完整] → 不伪造恢复结果；查询明确呈现 payload 缺失，避免 memory 将摘要误认为原文。
- [幂等算法变更] → 仅影响新记录；使用固定长度 digest，并以“长文本末尾不同仍可分别记录”的测试锁定行为。

## Migration Plan

1. 部署前执行新增 `LONGTEXT` 载荷列的 SQL，不修改或删除既有 summary/ext 数据。
2. 发布领域、仓储和 mapper 修改，使新 invocation 同时写摘要与完整 payload。
3. 在测试和预发布环境用超过摘要上限的 LLM/tool 事实验证插入、查询和回放。
4. 监控新增列的写入失败与 payload 大小；若需要回滚，可停止读取新列并保留其数据，旧摘要链路仍可工作。
5. 历史数据保持 payload 为 `NULL`，不执行虚假的反填；后续需要迁移时必须基于可获得的原始审计源另行设计。

## Open Questions

- 现有生产数据保留期和单次 invocation 允许的最大原始 payload 大小尚未产品化定义；本变更只保证数据库事实不按展示预算截断。
- 后续是否将大 payload 拆分到独立冷存储表、是否支持字段级脱敏和加密，待安全与运维需求明确后另立变更。
