## Why

当前 `web_fetch` 会在写入 artifact 前截断正文，使较长网页的后半段无法被后续 `artifact_read` 读取。该行为削弱了 artifact 作为可追溯、可按需读取产物的职责，也与参考项目 master 的“完整正文入文件产物、短摘要入 observation”分层不一致。

## What Changes

- `web_fetch` 将完整、已提取且已安全校验的网页正文写入 artifact，不再以 observation 或上下文预算作为 artifact 内容截断条件。
- 首次 `web_fetch` 的 LLM observation 收敛为标题、最终 URL、最多 500 字符正文摘要和 artifact 后续读取提示。
- `artifact_read` 保持按需、分段读取；默认单次正文读取额度调整为与 master 通用文件读取一致的 5,000 字符，并继续提供 `offset`、`hasMore` 和 `nextOffset`。
- artifact 引用追加到 observation 时只保留身份和定位元数据，不再拼接正文内容摘要。

## Capabilities

### New Capabilities

- `web-fetch-artifact-retention`: 网页抓取正文的完整 artifact 保留、受控 observation 与分段读取契约。

### Modified Capabilities

- 无。

## Impact

- 影响 Python `web_fetch`、`artifact_read` 和 artifact storage 的配置及测试。
- 影响 Java artifact observation 格式化和相关单元测试。
- 不修改数据库表、canonical tool payload、DeepSearch 链路或前端 API/SSE 协议。
