# 工作记忆旧会话查询阶段交接

对应 OpenSpec：`add-working-memory-session-search`。参考实现为完整新版 `D:/JavaStudy/ai-agent-master-02/ai-agent-master` 的 `SessionSearchTool`、`WorkingMemorySessionSearchService`、DAO 和 MyBatis Mapper。本阶段仅增加较老工作记忆的按需查询，工作记忆逐条持久化与压缩时机保持原状。当前代码等待用户审核；未提交、推送或归档。

## 已验证的完成事实

- `session_search` 沿用 master 的参数推断四模式：`query` 发现、`session_id + around_message_id` 滚动阅读、仅 `session_id` 阅读、无模式参数浏览近期会话。默认角色为 USER/ASSISTANT，可显式加入 TOOL；`limit`、`window` 有默认值和上限，非法参数返回明确错误。
- 查询直接读取主作用域的工作记忆消息，包含压缩后 `INVALID` 轮次，不读取 Ledger、Artifact 或压缩审计快照。SQL 通过 `session_ledger` 限定本地已登记会话。运行库的工作记忆三表、`session_ledger` 和 `ft_wm_msg_content` 已存在，无新表或迁移。
- FULLTEXT 优先使用已有 ngram 索引，SQL 执行异常时回退有界扫描。真实 MySQL 的 `EXPLAIN` 使用 `ft_wm_msg_content`；测试覆盖英文和中文命中、短词扫描、无命中、显式 TOOL、未登记会话排除、错误锚点、READ 和 scroll 顺序。来源重投影去重及 20/21/30/31 条 READ 边界由服务测试覆盖。
- discovery 返回限长片段、`session_id` 和 `match_message_id`；scroll 和 READ 返回角色、稳定键、消息 ID 与限长正文。压缩摘要被隐藏，默认隐藏 TOOL；不输出推理正文、图片或原始工具调用 JSON。master-02 DAO 中已声明但 XML 缺失的 `selectHistoryBySession` 已在本项目补齐，并修复其 READ 对 21 至 30 条消息漏读的问题。
- 工具在 `memory.working.enabled=true` 时由 `DefaultToolCollectionFactory` 注册；开发配置和默认 ReAct SYSTEM 仅加入简短的旧记忆使用引导。成功、零命中及失败 observation 均保留结构化结果或错误，供模型继续决策。关闭工作记忆时工厂不提供该工具。
- 真实 `gpt-6-sol` 主 ReAct 验收中，测试先将旧消息压缩为 INVALID；模型第一轮调用 `session_search(query)` 发现会话，第二轮用返回的 `session_id + around_message_id` 阅读，最终回答旧记忆中的“星期五”。验收 Run 为 `35a2025b-2ee6-4eec-8e6c-00c26e3761c9`，旧会话测试数据在测试结束后清理。该 Run 的工具调用经过既有 ToolRunner 和 Ledger，SummaryAgent 后置执行未报错。
- 定向回归共 38/38 通过，涵盖查询服务、真实 MySQL、工具工厂、ToolRunner、并发工具、工作记忆策略、Runtime Event 和 Replay；真实 ReAct 验收 1/1 通过。最终 MySQL 索引和边界补充测试 1/1 通过。OpenSpec strict 校验及 `git diff --check` 通过。

## 阶段内待验收与完成条件

- 用户尚未审核代码与效果。审核后再按用户明确命令决定提交、推送和归档；当前任务勾选表示实现与自动验证完成，不表示用户验收完成。
- 未做独立 HTTP 前端操作验收。本阶段没有新增 API、SSE 事件或展示投影；既有 ToolRunner、Runtime Event 和 Replay 定向回归已通过。若审核要求 UI 级证据，可用现有工作台触发同样的旧记忆查询并检查 Live/History 展示。

## 阶段外问题

- 本地单用户范围依赖 `session_ledger`。运行库中此前盘点的 27 个带工作记忆会话只有 11 个登记在该表；未登记的遗留会话不会出现在跨会话查询中。若要补历史登记，应另立数据治理工作，不能在查询工具中隐式放宽范围。
- 关键词查询沿用 master 的 FULLTEXT 和 LIKE 思路，不具备语义近似召回。未来若需要 RAG/向量匹配，应作为独立阶段评估。启用多用户前必须重做真实 owner 过滤，当前会话登记不是多用户授权机制。
- 既有 SummaryAgent 重复输出、工作记忆与部分 Ledger/SSE 过程事件之间的跨系统事务时序，均不是本阶段修改范围。

## 已修复的中间故障

- 首次真实 MySQL 测试在测试级未提交事务中插入消息后立即查询 InnoDB FULLTEXT，返回零命中。测试改为已提交写入、唯一 fixture、定向清理后，FULLTEXT 命中 INVALID 旧消息，后续回归通过。生产查询 SQL 未因此改动。

## 后续继续入口

先阅读本文件与 OpenSpec 的 `design.md`、`tasks.md`。本阶段完成的是较老工作记忆查询；长期偏好与记忆 Skill 沉淀分别规划，不要将本工具的关键词定位能力误写为语义 RAG，也不要把旧消息当作新的用户指令。
