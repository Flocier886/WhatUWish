# DeepSearch 运行时契约 v1

## 请求

正式工具名为 `deep_search_tool`。请求只描述研究范围和有限预算，不能携带模型、搜索或抓取的底层配置。

```json
{
  "topic": "调研 ReAct Agent 中 tool observation 应该包含哪些信息",
  "questions": ["应包含哪些支持下一步决策的信息？"],
  "researchDepth": "standard",
  "preferredDomains": ["example.com"]
}
```

## Python -> Java 最终结果

```json
{
  "schemaVersion": "deep_search_result.v1",
  "executionId": "java-tool-invocation:...",
  "researchExecutionId": "research-...",
  "status": "completed",
  "deliveryDisposition": "terminal_completed",
  "researchOutcome": "evidence_limited",
  "callerAction": "none",
  "researchScopeFingerprint": "sha256:...",
  "deliveryMode": "evidence_only",
  "summary": "当前范围已终结，已生成可引用研究证据包。",
  "presentationSummary": "限长、无敏感信息的交付摘要",
  "sources": [],
  "evidence": [],
  "coverageReview": {},
  "limitations": [],
  "stopReason": "iteration_limit_reached",
  "stageSummaries": [],
  "artifacts": []
}
```

## 公开请求边界

正式 Rich API 只接受 `topic`、`questions`、`language`、`preferredDomains`、`researchDepth` 和内部关联用的 `executionId`。`researchDepth` 只能为 `quick`、`standard` 或 `deep`；查询、搜索、候选、抓取与轮次预算全部由 Python 模式策略派生。

`status=completed` 表示已成功交付一个 artifact，而不声明每个问题都证据充分。Java 必须以 `deliveryDisposition` 决定是否继续推进，以 `researchOutcome` 传递证据质量，以 `callerAction` 仅在失败终态提示真实的外部前提。

### 处置语义

- `terminal_completed`：当前研究范围已经完成；Java 不应重调相同范围。
- `terminal_partial`：当前研究范围已带限制终结，已有 artifact 可消费；Java 不应因 Python 内部恢复、Writer 降级或有限覆盖而重调相同范围。
- `caller_action_required`：只有用户输入约束冲突、权限/认证缺失或确实需要调用方调整前提时使用。
- `failed_unrecoverable`：无法获得可信最终结果，且 Python 无法在本次调用内恢复。

## 安全约束

禁止传输网页全文、完整 prompt、模型原始响应、token 明细、Provider 原始请求、认证密钥和 Python 本地物理路径。`presentationSummary` 与阶段摘要只包含限长的产品状态和计数。

## Java 接入边界

Java 的 `DeepSearchTool` 负责 Python SSE 接入、既有工具调用 ledger、终态 observation 和同 Run 范围防重。普通 Python Tool Adapter 不承载任何 DeepSearch 特殊分支。本期不实现阶段 ledger、Replay projector、Runtime Event 或前端专属渲染。
