## 1. 契约收口

- [x] 1.1 从 Java dev/test 的 `deep_search_tool` Schema 移除执行预算字段，并将 `preferredDomains` 最大数量统一为 8。
- [x] 1.2 收紧 `DeepSearchStartRequest` 白名单，使 Java 通用 ReAct 不转发执行预算；补充 Java 请求转换测试。
- [x] 1.3 更新 Python/Java 配置合同测试，断言 Java 暴露的研究意图字段与 Python API 约束一致。

## 2. 安全错误诊断

- [x] 2.1 在 Python FastAPI 注册 DeepSearch 请求验证错误处理器，返回受控错误码与 violation，并补充 API 测试。
- [x] 2.2 让 Java SSE HTTP Client 安全读取限长非 2xx 错误体，识别受控验证错误并保持未知响应兜底；补充定向测试。

## 3. 终态语义

- [x] 3.1 修正零证据、预算耗尽场景的停止原因和限制说明，并补充工作流回归测试。

## 4. 验证

- [x] 4.1 运行 Python DeepSearch 定向与全量测试、Java DeepSearch 定向测试及 `git diff --check`。
