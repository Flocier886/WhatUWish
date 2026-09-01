## 新增需求

### 需求：通用 ReAct 只提交 DeepSearch 研究意图

系统必须让 Java `deep_search_tool` 的通用 ReAct Schema 只公开研究意图字段，不得公开 Python 工作流的执行预算字段。

#### 场景：ReAct 请求使用默认 quick 预算

- **当** ReAct 选择 `researchDepth=quick` 调用 `deep_search_tool`
- **那么** Java 只向 Python 发送主题、问题、语言、研究深度、域偏好及内部 executionId
- **并且** Python 按自己的 quick 深度预算运行搜索、抓取和核验

#### 场景：模型尝试传入低层预算

- **当** 模型输出 `maxFetches`、`maxSearches`、`maxResultsPerSearch` 或 `maxIterations`
- **那么** Java 的 DeepSearch 专属请求转换不得将这些字段转发到 Python
- **并且** 该调用不得因 `maxFetches=0` 而禁用正文核验

### 需求：Java/Python 对外契约一致

系统必须保持 Java Tool Schema 与 Python DeepSearch 请求模型的一致字段约束。

#### 场景：域偏好数量

- **当** Java Schema 提供 `preferredDomains`
- **那么** 最大数量必须与 Python API 一致，均为 8

### 需求：验证错误可安全诊断

系统必须将 DeepSearch 输入验证失败转化为不泄露请求内容的、可行动的错误结果。

#### 场景：Python 拒绝超出协议的请求

- **当** Python DeepSearch API 因请求模型校验失败返回 422
- **那么** 返回体必须包含稳定错误码和受控 violation
- **并且** 不得包含原始输入字段值或完整请求体

#### 场景：Java 接收受控验证错误

- **当** Java 收到上述 422 响应
- **那么** 工具 observation 必须说明是哪个输入字段不符合何种限制
- **并且** 不得透传未知上游响应正文

### 需求：零证据终态忠实表达事实

系统必须区分“覆盖充分”与“无已核验证据但预算耗尽”。

#### 场景：无正文抓取能力或抓取预算耗尽

- **当** 本轮结束时已核验证据为 0 且没有剩余搜索或抓取预算
- **那么** 停止原因必须为 `no_verified_evidence_budget_exhausted`
- **并且** 不得为 `coverage_sufficient`
