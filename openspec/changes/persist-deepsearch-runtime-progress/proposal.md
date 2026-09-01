## Why

`deep_search_tool` 目前只能以普通 Python 工具终态接入 Java：Python 内部已经产生阶段与 artifact SSE 事实，但 Java 没有在运行期间逐条持久化、去重并发布这些事实。将其继续塞入 `tool_invocation_ledger` 或在最终一次性写入 `stages_json` 都会混淆通用调用账本、运行事实和 DeepSearch 专属领域状态，且无法保证“先持久化、再发布”的实时恢复能力。

## What Changes

- 新增通用、追加式的 Runtime Event Fact 持久化能力：保存受控的关键运行事实、稳定顺序、上游事件身份、artifact 引用与安全展示补充；事务提交后才发布 Java Runtime SSE。
- 新增 DeepSearch 专属执行记录：一对一关联 `tool_invocation_ledger`，保存查询、研究模式、生命周期、终态摘要、报告 artifact 关联、事件消费进度与安全失败信息。
- Java 为 `deep_search_tool` 建立专属 Python SSE 消费与映射链路，校验版本化上游事件，进行幂等去重、顺序校验、持久化和受控 Runtime SSE 发布。
- 继续复用 `artifact_ledger` 作为唯一真实 artifact 账本；完整网页、报告、证据正文、prompt 和原始模型响应不得进入工具调用账本、运行事件表、SSE 或 Replay 默认载荷。
- Rich 执行中的 progress 不进入 ReAct 上下文；仅在 DeepSearch 终态生成一次受控 `llmObservation`，其中包含摘要、限制和 artifact 读取指引。
- 新增数据库表、索引、外键和字段时，DDL MUST 使用清晰的中文 `COMMENT` 注释说明其职责与语义。

## Capabilities

### New Capabilities

- `runtime-event-fact-persistence`: 受控运行事件事实的有序、幂等、先持久化后发布能力。
- `deepsearch-rich-execution`: DeepSearch 专属执行记录、Python SSE 消费、artifact 关联与最终 observation 收口能力。

### Modified Capabilities

- 无。

## Impact

- 影响 Java domain、case、infrastructure、MyBatis mapper 与数据库迁移脚本。
- 影响 DeepSearch Java 专属调用入口、既有 `DefaultToolRunner` / Runtime Event 发布入口的协作边界。
- 新增 Runtime Event 持久化读取能力，为下一阶段 DeepSearch 专属 Replay / 前端展示提供事实来源。
- 不修改 Python DeepSearch 的研究算法、数据库既有工具调用表字段、前端页面或专属 Replay UI。
