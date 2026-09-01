## MODIFIED Requirements

### Requirement: 独立 DeepSearch 研究规划与调用边界

系统 MUST 将 `deep_search_tool` 视为拥有自身研究规划的 Rich Tool。Java 面向 ReAct 的默认工具 Schema MUST 仅暴露研究主题、问题、深度、偏好域和可选的更严格预算，不得暴露内部 `queries` 参数。Python 独立 API 可以继续接受显式 `queries`，但仅在调用方明确使用该 Python 协议时跳过 Planner；Java 默认调用 MUST 让 Python Planner 根据研究问题生成互补查询。

#### Scenario: Java ReAct 发起常规 DeepSearch
- **WHEN** Java ReAct 根据用户任务调用 `deep_search_tool`
- **THEN** 工具 Schema MUST 不包含 `queries` 参数，且请求仅凭 topic/questions/depth 等研究意图进入 Python
- **AND** Python MUST 执行 Planner 并产生受预算约束的互补查询

#### Scenario: Python API 明确提交查询
- **WHEN** 独立 Python API 请求显式携带一个或多个 `queries`
- **THEN** Python MAY 将其视为受控检索脚本并跳过 Planner
- **AND** 显式查询仍 MUST 经过问题策略、预算、选源、抓取和 quote 验证
