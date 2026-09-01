# 设计：DeepSearch Rich Tool 调用契约收口

## 输入边界

`deep_search_tool` 是通用 ReAct 面向研究任务的产品能力，不是低层检索脚本。Java Schema 只公开研究意图：

- `topic`：必填研究主题；
- `questions`：可选关注问题；
- `language`：可选输出语言；
- `researchDepth`：产品级深度选择；
- `preferredDomains`：可选来源域偏好，最多 8 个合法域名。

`maxSearches`、`maxResultsPerSearch`、`maxFetches`、`maxIterations` 是 Python 工作流的执行预算。它们继续存在于 Python 的独立 Rich API 模型中，但不出现在 Java ReAct 的 Tool Schema，也不被 `DeepSearchStartRequest.from` 转发。这样通用 Agent 无法以 `maxFetches=0` 等参数破坏“需要正文核验”的工具语义。

Python 仍然以 `researchDepth` 计算默认/上限预算；Java 未提供预算字段时不改变 Python 的既有裁决规则。

## 验证错误协议

Python 应注册 `RequestValidationError` 处理器。对于 DeepSearch 路径，其响应必须是稳定、限长且不含原始请求正文的 JSON：

```json
{
  "errorCode": "deep_search_request_invalid",
  "message": "DeepSearch 请求不符合输入契约。",
  "violations": [
    {"field": "preferredDomains", "rule": "too_long", "limit": 8}
  ]
}
```

只返回字段路径、Pydantic 错误类型和可安全解释的 `ctx` 限制值；不得回显 `input`、topic、questions、prompt、完整 URL、认证信息或任何原始 payload。

Java HTTP Client 在非 2xx 时读取受限大小的响应正文，解析上述稳定协议。若协议正确，抛出 `deep_search_request_invalid` 并在错误消息中附带可行动的字段说明；对于未知非 2xx 响应，继续使用通用 `deep_search_http_error`，避免把任意上游响应透传给 LLM。

## 终态事实语义

Coverage 模型输出 `finish` 不等于研究一定充分。`IterationNode` 在不再补查时必须根据事实归类：

- 有已核验证据：`coverage_sufficient`；
- 零条已核验证据且搜索或抓取预算已耗尽：`no_verified_evidence_budget_exhausted`；
- 零条已核验证据但尚有预算且模型仍不提供合法补查：`no_verified_evidence`。

该值进入结果、artifact 和 Java observation，使 ReAct 能判断是否应改变范围、提高深度或等待用户调整请求。

## 测试策略

- Python：验证 DeepSearch Schema、配置合同、HTTP 422 受控错误体，以及零证据终态分类。
- Java：验证 Java Start Request 会过滤执行预算，配置 Schema 不再暴露预算字段，HTTP Client 能解析受控验证错误，同时对未知非 2xx 保持安全兜底。
- 回归：运行 DeepSearch Python 测试集、Java DeepSearch 定向测试和 `git diff --check`。
