## 1. 完整事实载荷协议

- [x] 1.1 审核 LLM 请求/响应与工具请求/结果的现有领域模型，确定必须原样持久化的字段以及禁止写入的敏感运行时字段。
- [x] 1.2 为 LLM invocation 定义版本化完整 request/response payload 组装与读取约定，覆盖 messages、tool calls、参数、响应、usage、完成原因、provider/model、metadata 和错误事实。
- [x] 1.3 为 tool invocation 定义版本化完整 request/result payload 组装与读取约定，覆盖 arguments、metadata、outputText、llmObservation、structuredOutput、ledgerFacts、artifactRefs、attributes、状态、错误和时间事实。

## 2. 数据库与仓储映射

- [x] 2.1 在 `docs/sql` 增加 LLM/tool invocation ledger 的增量迁移 SQL，为 request/response 完整 payload 增加 `LONGTEXT NULL` 字段，并说明历史行保持 payload 缺失。
- [x] 2.2 扩展 LLM/tool invocation 的领域实体、基础设施 PO、MyBatis resultMap 和 insert 映射，使完整 payload 可往返保存与读取。
- [x] 2.3 扩展 MySQL 与内存仓储的实体转换和查询行为，确保新旧记录共存时不把摘要或 ext 误标为完整事实。

## 3. 记录、幂等与查询行为

- [x] 3.1 修改 `LedgerRecordingService`：先构造完整 LLM/tool 事实载荷，再从同一来源生成受限摘要；完整 payload 禁止调用摘要或展示截断逻辑。
- [x] 3.2 修改 LLM invocation 幂等键生成：优先使用稳定调用标识，缺失时基于完整 canonical 请求载荷计算固定长度摘要，移除对截断消息摘要的依赖。
- [x] 3.3 扩展 `LedgerQueryService` 和相关回放事实读取边界，使新记录可取得完整载荷，历史 payload 缺失时能被明确识别。
- [x] 3.4 审核 memory extractor 与现有 ledger consumer，确保本变更不改变 LLM context 注入预算，并为后续 memory 从完整事实读取保留正确入口。

## 4. 回归测试与验证

- [x] 4.1 为 LLM ledger 增加超过摘要上限的 messages/response 测试，断言摘要受限而完整 payload 原样保留。
- [x] 4.2 为 tool ledger 增加超过摘要上限的 arguments/output/observation/structured result 测试，断言完整 payload 可查询且失败事实完整保存。
- [x] 4.3 增加 LLM 长消息仅在截断点之后不同的幂等测试，断言两条调用不会被错误合并。
- [x] 4.4 增加历史 payload 为空与新旧记录混合的查询测试，断言系统不伪造完整事实。
- [x] 4.5 执行目标模块测试编译与相关单元测试；在可用 MySQL 环境执行迁移后验证 mapper 对 LONGTEXT 载荷的真实写入和读取。
