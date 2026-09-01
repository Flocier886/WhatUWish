## 1. Python 控制边界

- [x] 1.1 让有效预算以 `researchDepth` 默认值和运行时硬上限为上界，调用方只可收紧；补充 quick 放大预算与收紧预算回归测试。
- [x] 1.2 将同域来源从 Python 硬拒绝中移除，保留硬校验；重构空选源后备为先跨域、后同域不同 URL 的两阶段选择。
- [x] 1.3 为选源校验补充不泄露正文、Prompt 或 URL 的拒绝原因聚合日志与回归测试。

## 2. Java Rich Tool 默认输入

- [x] 2.1 从 dev/test 的 `deep_search_tool` Schema 移除 `queries`，保留研究问题、深度、域偏好和可选收紧预算。
- [x] 2.2 更新 Java/Python Schema 合同测试，保证 Java 默认调用不再绕过 Python Planner。

## 3. 验证

- [x] 3.1 运行 Python 定向与全量测试、Java DeepSearch 定向测试和 `git diff --check`。
- [x] 3.2 重启 Python 服务，确认真实 Tavily 任务可见 Planner 执行、深度预算收紧和互补选源日志。
