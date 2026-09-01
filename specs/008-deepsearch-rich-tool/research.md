# 技术研究：DeepSearch Rich Tool 稳定性交付

## 决策 1：把模型不合格计划视为 Python 内部恢复问题

**Decision**：Planner 在业务验证失败后先执行一次受控语义修复；仍不合格则编译确定性保守计划。

**Rationale**：空查询、重复、无效问题索引、策略缺失、维度不匹配与覆盖缺失，都是工具内部模型控制问题。让 Java ReAct 重调相同工具只会消耗更多步骤和模型调用，且新一次调用没有上一轮恢复上下文。

**替代方案**：直接返回 `research_llm_response_invalid`。拒绝，因为它把 Python 应消费的错误错误暴露给调用方。

## 决策 2：Writer 有独立交付策略

**Decision**：Writer 不复用普通节点默认的 30 秒请求时限。它拥有独立的超时、最大尝试次数、输入裁剪预算和输出 token 上限；最终使用确定性 evidence-only report 作为正式交付降级。

**Rationale**：Writer 输入最大、责任最重，未来还会扩展为可展示的产物编写过程。普通 Planner/Selector 的时限不适用于它，但也不应以无限等待代替策略。

**替代方案**：只加长全局模型 timeout 或只继续加 prompt。前者让短节点无谓变慢，后者不能保证请求超时或 JSON/上游失败后的交付。

## 决策 3：终态处置而不是只有 success/failed

**Decision**：使用明确的交付处置语义，将“带限制但范围已终结”与“调用方必须改变前提”区分。

**Rationale**：`partial_success` 只能表达覆盖程度，不能表达是否仍应由 Java 重调。Writer 降级或未覆盖的真实限制，不应让 Java 再次从头研究同一范围。

## 决策 4：同 Run 的 Rich Tool 语义防重

**Decision**：通过非敏感研究范围指纹和当前 Run 已有 DeepSearch 终态事实，阻止相同范围的重复调用。防重只存在于 `DeepSearchTool` 的专属路径。

**Rationale**：这是调用方边界的最后一道保护，不将 Python 单次运行状态伪造为跨会话 memory，也不污染普通工具适配器。

**替代方案**：全局缓存整个结果或修改 ReAct 通用循环。前者有过期/权限/跨用户风险，后者会污染所有工具并超出本期。

## 决策 5：为前端保留结果摘要，不提前实现事件持久化

**Decision**：结果只输出安全、限长的交付模式、摘要和阶段摘要。实时阶段持久化、Replay projector、SSE 发布和前端恢复另立版本。

**Rationale**：当前窗口切换导致 Live 内容消失，是前端内存状态和未实现 Replay 的问题；不能用未完成的实时链路污染 DeepSearch 的交付实现。
