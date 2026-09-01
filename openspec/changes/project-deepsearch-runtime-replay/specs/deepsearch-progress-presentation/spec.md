## ADDED Requirements

### Requirement: 前端按版本化 presentation 渲染 DeepSearch Progress
前端 SHALL 只根据后端提供的 `presentationKind`、`presentationSchemaVersion` 和受控 `presentationData` 渲染 DeepSearch Progress，不得按工具名、数据库 JSON、Python 原始 SSE 或日志文本推断展示内容。首批 MUST 支持搜索结果、来源选择、抓取结果、证据摘要、artifact 和完成摘要六类 `deep_search.*.v1` presentation。

#### Scenario: 渲染搜索结果
- **WHEN** 前端收到 `deep_search.search_results.v1` 的合法 `TOOL_PROGRESS`
- **THEN** 前端 MUST 展示受控查询和候选来源的标题、域名、URL、提供方及摘要，且不得展示网页正文

#### Scenario: 渲染抓取和证据结果
- **WHEN** 前端收到合法的抓取或 evidence presentation
- **THEN** 前端 MUST 展示受控状态、计数、截断事实、错误代码、claim、quote preview 和验证状态，且不得展示原始响应或完整证据正文

### Requirement: 未知 presentation 受控降级
前端 SHALL 对未知 presentation kind、未知 schema 或不符合字段约束的数据使用受控的详情不可用状态，并继续显示阶段、状态和时间。前端 MUST 不以 `JSON.stringify`、原始 payload dump 或工具名分支替代该降级行为。

#### Scenario: 接收未知 schema
- **WHEN** 前端接收一个未支持 schema 版本的 `TOOL_PROGRESS`
- **THEN** 前端 MUST 保留该运行事实的基本状态，并 MUST 不渲染原始 `presentationData`

### Requirement: 同一 artifact 只呈现一个主要产物卡片
前端 SHALL 以 `artifactId` 将 `deep_search.artifact.v1` Progress 与 `ARTIFACT_CREATED` 关联。正式 artifact 事件 MUST 拥有主要产物卡片；过程事实仅作为对应研究阶段的状态和详情，不能生成第二张独立产物卡片。

#### Scenario: 正式 artifact 晚于过程事件到达
- **WHEN** 前端先收到关联 artifact ID 的 DeepSearch Progress，后收到 `ARTIFACT_CREATED`
- **THEN** 前端 MUST 将既有过程状态关联到正式 artifact 卡片，而不是保留两张独立产物卡片

### Requirement: 时间线与对话过程复用同一展示投影
前端 SHALL 让时间线、运行详情和对话过程摘要消费同一份 Runtime Event presentation 适配结果，避免一个视图显示来源而另一个视图退化为原始 JSON。

#### Scenario: 从历史 Run 打开时间线
- **WHEN** 用户加载包含 DeepSearch Progress 的 History Replay
- **THEN** 时间线和对话过程摘要 MUST 展示与 Live SSE 相同类型的来源、抓取、证据、artifact 和完成信息
