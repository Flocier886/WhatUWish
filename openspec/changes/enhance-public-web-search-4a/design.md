## Context

本站 Python `SearchProviderSet` 已为 DeepSearch 并发聚合 Tavily 候选，普通 `web_search` 复用同一对象。master Java `WebSearchTool` 使用 Grok → GPT → Exa → Tavily → Brave 的优先级失败切换，`WebFetchTool` 使用抓取后按 prompt 提炼。本站的网页正文已登记 source Artifact，并由 `artifact_read` 与 3C 分析链消费。

## Goals / Non-Goals

**Goals:** 将 master 的搜索协议、域名过滤、优先级及网页提炼行为适配至本站现有 Python 工具；维持来源、Artifact 与 observation 合同；提供离线验证和后续真实验收入口。

**Non-Goals:** 重写 DeepSearch 主流程、引入新的搜索账本或前端专属 Renderer；在未配置新增上游时声称其真实可用；实施 4B/4C 平台检索。

## Decisions

1. Provider 列表按配置顺序执行。新配置示例列出 master 的默认优先级；现有单 Tavily 配置继续可用。普通 `web_search` 使用首个返回有效来源的 Provider，DeepSearch 保持并发聚合，避免改变研究覆盖率。
2. 复用 `SearchHit` 归一化。Exa/Tavily 原生域名字段；GPT Responses 原生 filters；Brave/Grok 使用 master 的 `site:` 查询语法。所有结果再以规范化主机名过滤，防止上游忽略过滤条件。GPT/Grok 的原生摘要独立保留；仅有摘要无引用时继续查找有引用的 Provider，最终仍无链接则将摘要标记为无引用。
3. 新 Provider 适配器只接收服务端配置的 endpoint、model、key，LLM 不可传入凭据。复用统一 HTTP 错误分类；Grok 先 server tool，失败后 `search_parameters`。API 差异在适配器内收敛，不改 Java/Python 通用工具协议。
4. `web_fetch.prompt` 可选以兼容旧调用。先保存完整提取正文的 source Artifact，再借用已有 OpenAI-compatible 模型配置做有限长度提炼。模型失败时返回有界原文及降级标记，Artifact 不丢失。

## Risks / Trade-offs

- 上游账号可能没有 web search 权限或网关不兼容 Responses/xAI 特殊字段 → 将协议错误归类并切换，真实能力需用户配置后验证。
- 外部搜索结果不一定遵守域名过滤 → 统一结果后过滤；无有效来源时尝试下一上游。
- `web_fetch` 的模型提炼增加成本及延迟 → 仅传 prompt 时调用，限制输入长度与超时，失败降级。
- DeepSearch 多上游聚合可能增加请求成本 → 仅配置的上游参与；部署时可只保留所需 Provider。

## Migration Plan

现有 Tavily 配置无需迁移。需要多源时在忽略提交的 `application.local.yaml` 中设置 `web-search.providers`；新增 Provider 的 endpoint/model/key 由用户配置。回滚可移除该列表并恢复单 Tavily 配置。真实联网、Agent 观察、Live/Replay 验收待用户下令。

## Open Questions

用户最终选用哪些新增搜索源、其账号是否开通 native web search、其 OpenAI/xAI 网关是否兼容 master 协议，均待配置后的真实测试确认。
