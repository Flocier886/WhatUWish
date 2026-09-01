# 修复 DeepSearch Rich Tool 调用契约

## 背景

真实 ReAct 验收暴露出 DeepSearch 的 Java 调用面与 Python 独立 API 的契约边界不清：

- Java Schema 允许最多 20 个 `preferredDomains`，Python API 仅允许 8 个，导致请求在 Python 路由前返回 HTTP 422；
- 通用 ReAct 可以填写 `maxSearches`、`maxResultsPerSearch`、`maxFetches` 与 `maxIterations`。模型实际填出 `maxFetches=0`，使 DeepSearch 无法抓取正文、定位 quote 或形成已核验证据；
- Java 在非 2xx 时丢弃 Python 的响应体，Agent 只能看到不可行动的“HTTP 422”；
- 零条已核验证据且无剩余搜索/抓取预算时，Python 将终态错误标为 `coverage_sufficient`，与运行事实不符。

## 目标

1. 将 Java ReAct 的 `deep_search_tool` 输入面收口为研究意图：`topic`、`questions`、`language`、`researchDepth`、`preferredDomains`。
2. 保留 Python DeepSearch 独立 API 的高级预算字段，供直接 API 或未来明确的专用工作流使用；Java 通用 ReAct 不再拥有这些执行控制权。
3. 统一 Java 配置与 Python 请求模型的字段数量、范围和语义，并以自动化合同测试防止再次漂移。
4. 对 Python 输入验证错误提供受控的字段路径、错误类型和限制信息；Java 安全地读取限长错误体并产生可行动的工具 observation。
5. 让无证据且预算已耗尽的 DeepSearch 返回事实型停止原因，而不是误导性的完成语义。

## 非目标

- 不实现 Rich Tool Progress Ledger、Replay 专属投影、Runtime Event 或前端展示。
- 不改变 Python 内部 Planner、Search、Fetch、Ground、Writer 的职责边界，也不引入新的搜索 Provider。
- 不删除 Python 独立 API 上的高级预算字段。
- 不在本变更治理 ReAct 对同一 artifact 的重复读取；该问题独立于 DeepSearch 请求合同。
