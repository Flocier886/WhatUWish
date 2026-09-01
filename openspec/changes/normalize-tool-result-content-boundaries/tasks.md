## 1. 调用账本与数据库职责审计

- [x] 1.1 审计 `ToolInvocationLedgerEntity`、MyBatis/SQL migration、`LedgerRecordingService` 和全部 `ext_json` 读取点，确定 `ext_json` 是否还承载不属于 canonical payload 的独立事实。
- [x] 1.2 为新 Tool Invocation payload 定义 v2 canonical request/response 结构和字段白名单，明确旧 v1 的只读诊断兼容边界。
- [x] 1.3 删除被 v2 替代的 response payload / `ext_json` 重复写入；若审计确认 `ext_json` 无独立职责，添加可回滚 migration 并移除实体/Mapper 字段。
- [x] 1.4 补充 Java ledger 单元测试，验证 v2 新写入没有 `outputText`、`outputData`、`structuredOutput`、`rawPayload` 的并列重复副本，且历史 v1 读取不受影响。

## 2. Python 长内容与 Artifact 边界

- [x] 2.1 审计现有 Python artifact storage、descriptor 和 Java artifact collector 的可复用入口，确定 `web_fetch` 可声明真实 artifact 的最小实现路径。
- [x] 2.2 改造 `web_fetch`：将提取正文保存为受控 artifact，返回 descriptor、长度/截断元数据和限长 observation，不再在 output/structured 中返回正文主体。
- [x] 2.3 改造 `artifact_read`：支持受控 `offset` / `limit`，只返回定位元数据、`hasMore` 和 `nextOffset`，不再在 structured 中返回完整正文。
- [x] 2.4 补充 Python 工具测试，覆盖完整网页 artifact、受限截断、artifact 写入失败、默认预览、后续分段读取、无效范围以及大文本不进入 structured 的场景。

## 3. ReAct Observation 与 DeepSearch 收口

- [x] 3.1 审计 `PythonToolAdapter`、`DefaultToolRunner`、`ReActAgent` 的结果映射和 TOOL message 写入，删除为旧 payload 保留的冗余映射，保证 `llmObservation` 是唯一决策输入。
- [x] 3.2 为 `web_fetch`、`artifact_read` 和 DeepSearch 定义/接入服务端 observation 总预算、截断事实与继续动作提示；不通过 Runner 拼接完整结构化结果。
- [x] 3.3 收紧 DeepSearch 的 ledger 投影，保留 controlled summary 与 artifact refs，移除同一终态摘要的重复 payload 写入，并验证完整报告/evidence/SSE 不进入 Tool Invocation。
- [x] 3.4 补充 Java 单元和集成测试，验证多工具 ReAct 仍保留独立 toolCallId/observation，长内容不会污染其他工具 observation。

## 4. 验证与交接

- [x] 4.1 运行受影响 Java 模块的编译和测试，以及 Python 定向测试；修复由新契约暴露的真实回归。
- [x] 4.2 执行一次真实或受控端到端 ReAct 验收，检查新 Tool Invocation payload、LLM 可见 observation 和 artifact ledger 的内容边界。
- [x] 4.3 更新相关交接文档，记录 v2 payload、删除的旧兼容路径、`ext_json` 最终处置、已知的全局 context budget 非目标，以及 Stage 3 的恢复前提。
