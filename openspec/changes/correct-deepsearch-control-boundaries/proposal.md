## Why

真实验收表明 DeepSearch 虽能完成搜索、证据校验和 artifact 生成，但三个控制边界被错误放在 Java ReAct 主 Agent 或 Python 的硬拒绝规则中：`quick` 预算可被调用方放宽、显式 `queries` 会默认绕过内部 Planner、跨域多样性会将同域的互补官方文档压缩为单页。这会直接削弱 Rich Tool 作为独立研究 Agent 的产出质量。

## What Changes

- Python 以 `researchDepth` 的产品预算为最终上限；Java/调用方传入的次数参数只允许进一步收紧，不能把 `quick` 扩大为运行时硬上限。
- 从 Java `deep_search_tool` 的默认 Schema 移除 `queries`，使 ReAct 默认只提交研究目标、问题、深度和域偏好，由 Python Planner 生成互补查询；Python 独立 API 仍保留显式查询的受控能力。
- 将域名多样性从 Python 的同域硬拒绝改为来源选择 Prompt 的软排序信号；Python 继续强制候选集、问题范围、证据类型、偏好域、去重和预算等硬约束。
- 为选源建立受控的拒绝原因统计日志，区分候选集、范围、证据类型、偏好域、重复和预算原因，不输出 Prompt、网页正文或密钥。
- 补充 Java 工具 Schema 合同、Python 预算/规划/选源回归测试。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `deep-search-rich-research-agent`: 调整 Java 到 Python 的请求控制边界与 DeepSearch 内部规划默认行为。
- `research-evidence-gathering`: 调整有效预算裁决、来源多样性约束与选源可观测性要求。

## Impact

- Python：`app/research` 的预算构建、选源校验和日志，以及对应测试。
- Java：`application-dev.yml`、`application-test.yml` 中 `deep_search_tool` 的参数 Schema 与配置合同测试。
- 不修改 DeepSearch SSE 协议、Java Ledger、Replay、artifact 落账或前端 Renderer。
