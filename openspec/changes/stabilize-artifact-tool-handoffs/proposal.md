## Why

当前 Rich Tool 已能把 DeepSearch 等工具的产物登记为 Artifact，但后续 Report 消费这些材料时仍依赖 LLM 从 observation 中记住并手工转写 `inputArtifactIds`。这一额外协调步骤会诱发重复读取、遗漏输入或工具链中断，使自然用户任务无法稳定从“完成调研”推进到“交付报告”。

本次需要把已登记 Artifact 作为当前任务可被下游能力受控消费的资源，同时保持 Artifact Ledger、访问边界与显式选择能力，不将 DeepSearch 与任一消费者硬编码绑定。

## What Changes

- 新增运行期的当前任务 Artifact 输入视图：基于既有 Artifact Ledger / Run 上下文筛选可作为后续工具输入的产物，不创建平行存储或暴露存储 locator。
- 为 `report_tool` 增加当前任务研究材料的自动输入选择模式；保留现有 `inputArtifactIds` 显式模式以支持精确指定和兼容调用。
- 调整 DeepSearch 完成后的受控 observation，使其表达“材料已可供后续报告消费”，而不是要求模型先读取全文或机械转抄底层参数。
- 为跨工具 Artifact 选择补充定向测试，覆盖优先级、空候选、显式输入、同 Session 边界和 locator 不外泄。
- 在交接记录中登记后续“普通 Python 工具按边界分类治理”的待办；该治理不在本变更实现范围内。

## Capabilities

### New Capabilities

- `runtime-artifact-handoff`: 将已登记的运行产物以受控、可筛选且不暴露物理 locator 的方式提供给下游工具消费。

### Modified Capabilities

- 无。

## Impact

- 影响 Java Runtime 的 Artifact 查询/解析、`report_tool` 入参解析与 DeepSearch 最终 observation。
- 影响 Report 的 Python 请求输入，仅由 Java 在授权后补充已有的 Artifact descriptor，不新增前端 API、数据库主表或 Python 通用工具协议。
- 后续 RAG 入库、生图参考和数据分析可复用本次的 Artifact handoff 合同，但不在本次接入。
