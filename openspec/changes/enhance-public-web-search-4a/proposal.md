## Why

当前公域检索只有 Tavily 上游，普通搜索缺少域名筛选与上游失败切换；`web_fetch` 虽保存了可追溯网页来源，但不能直接按问题提炼正文。4A 在既有 DeepSearch、Artifact 和工具合同上补齐 master 已实践的搜索能力。

## What Changes

- 支持 Grok、GPT Responses、Exa、Tavily、Brave，普通搜索按配置优先级逐个尝试，DeepSearch 保留多源聚合。
- `web_search` 接收互斥的 `allowed_domains` 和 `blocked_domains`，向支持的上游传递过滤，并对返回结果再次校验。
- `web_fetch` 增加可选 `prompt` 提炼，原始网页仍登记 source Artifact；模型失败时返回受限原文摘要和可追溯降级信息。
- 增加无密钥配置模板、离线协议及回归测试、专题交接；新增上游真实联网验收待用户配置并下令。

## Capabilities

### New Capabilities

- `public-search-4a`: 多源公域搜索、域名过滤、失败切换和可追溯网页提炼。

### Modified Capabilities

无。

## Impact

Python 搜索 Provider、普通网页工具、配置模板和定向测试；Java 工具目录中的公开参数。现有 DeepSearch 搜索候选、source Artifact、Live/Replay 结构保持兼容。新增 Provider 需用户自行在忽略提交的本地配置中填写凭据，真实联网验证与最终验收不在本次离线实施事实内。
