## Why

主 ReAct 已将消息逐条持久化，并在压缩后保留 INVALID 历史，但模型目前只能看到当前工作记忆投影，无法按需找回较老对话。新版 master-02 已提供直接查询工作记忆表的 `session_search` 链路，本阶段借用该实现，使旧消息可被发现、定位和阅读。

## What Changes

- 为主 ReAct 增加 `session_search` 工具，沿用 master 的参数推断模式：关键词发现、消息锚点滚动阅读、指定会话阅读、近期会话浏览。
- 直接查询 `ai_agent_working_memory_message` 与 turn 历史，包含压缩前 INVALID 消息；复用已建的 ngram FULLTEXT 索引，并在全文查询异常时回退扫描。
- 保留 master 的默认 USER/ASSISTANT 角色过滤、受限片段/正文、消息来源键和会话元信息；让工具 observation 向模型提供继续阅读所需的 `session_id` 和消息锚点。
- 将 master 的 userId 归属查询简化为本地单用户范围，以现有 `session_ledger` 关联会话；补齐 master-02 中声明但未映射的会话 READ SQL。
- 仅调整工具注册和与之相应的 ReAct 提示词引导，不改工作记忆写入、压缩算法、Ledger/Artifact、前端协议或 SummaryAgent。

## Capabilities

### New Capabilities

- `working-memory-session-search`: 主 ReAct 按需检索和阅读持久化的较老会话消息。

### Modified Capabilities

无。

## Impact

- 主要涉及领域层工具与检索契约、基础设施层 MyBatis 检索服务/Mapper、应用层工具配置和 ReAct 提示词。
- 复用现有三张工作记忆表、`session_ledger` 与 `ft_wm_msg_content` 索引；预计无需新表、RAG 同步管线、前端 API 或数据库迁移。实施时须核查运行库索引是否与既有 DDL 一致。
- master-02 的 `selectHistoryBySession` 只有 DAO 声明和测试 mock，缺少 XML 映射；本项目的 READ 路径必须自行补齐 SQL 并用真实 MySQL 验证。
