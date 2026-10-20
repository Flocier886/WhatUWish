## 1. 查询基础

- [x] 1.1 核对运行库工作记忆三表、`session_ledger` 与 `ft_wm_msg_content`；对照 master-02 的 `WorkingMemorySearchMessage`、DAO 和 mapper，记录本项目字段与状态差异。
- [x] 1.2 增加只读检索投影与 MyBatis 方法：会话/跨会话 FULLTEXT、异常回退扫描、锚点前后、完整会话历史、近期会话及会话元信息；所有消息查询限定 `memory_scope='main'`、未删除记录，并包含 INVALID。
- [x] 1.3 补齐 master-02 缺失的 `selectHistoryBySession` SQL；用真实 MySQL 验证 READ、scroll 顺序、索引命中和本地会话账本关联，不新增记忆表。

## 2. 检索服务

- [x] 2.1 参考 master-02 的 `SessionSearchRequest` 与 `WorkingMemorySessionSearchService` 实现四模式参数判定、默认值/上限、错误处理、角色过滤、压缩摘要隐藏及来源键去重；将 userId 归属改为本地 `session_ledger` 范围。
- [x] 2.2 实现 discovery 的轻量锚点、browse 的会话摘要、scroll 的前后窗口与 read 的受限正文；修正 master READ 对 21 至 30 条消息的遗漏，并限制返回字段与长度。
- [x] 2.3 用定向测试覆盖 INVALID 查询、来源重投影、无命中、短词/中文、FULLTEXT 异常回退、TOOL 显式过滤、跨会话范围、不存在会话/锚点和 20/21/30/31 条 READ 边界。

## 3. 主 ReAct 工具对接

- [x] 3.1 参考 master `SessionSearchTool` 的参数描述与结果字段，按本站 `BaseTool`/`ToolResultPayload` 实现 `session_search`，在工作记忆启用时注册到 `DefaultToolCollectionFactory`，并更新开发配置与默认稳定 SYSTEM 的简短旧记忆使用规则。
- [x] 3.2 核实工具成功、零命中及失败的 `llmObservation` 均保留模型下一步决策所需信息；现有 Tool Ledger、Runtime Event、Replay 和 SummaryAgent 交付合同不发生回归。

## 4. 验证与交接

- [x] 4.1 运行定向构建和测试，使用真实 MySQL 验证“已有旧消息 → 压缩为 INVALID → 工具发现 → 锚点阅读”的闭环；再做一次真实主 ReAct 工具调用，确认模型能消费 observation 并给出基于历史的回答。
- [x] 4.2 执行 `openspec validate add-working-memory-session-search --strict`、相关回归及 `git diff --check`；记录已验证事实、阶段内待验收、阶段外问题和已修复中间故障到独立交接文档，等待用户审核后再考虑提交/推送/归档。
