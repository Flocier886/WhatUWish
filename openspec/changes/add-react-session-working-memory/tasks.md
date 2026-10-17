## 1. 工作记忆存储

- [x] 1.1 对照新版 master 的 turn/message/compaction 表，编写适配本项目字符串 `runId` 的独立增量 DDL，并注明部署顺序与回退方式。
- [x] 1.2 建立工作记忆领域模型、消息投影/恢复器及 Repository Port，验证 USER/ASSISTANT/TOOL、toolCalls、toolCallId 和消息顺序可往返。
- [x] 1.3 实现 MyBatis DAO/mapper 与 MySQL Repository：加载 READY、按 requestId 幂等追加成功 turn、事务内替换 READY 投影、保留 INVALID 历史和压缩记录。
- [x] 1.4 提供与项目 `ledger.persistence=memory` 测试配置兼容的内存 Repository，保证测试不依赖外部 MySQL。

## 2. 跨 Run 工作记忆对接

- [x] 2.1 在主 ReAct 入口优先加载当前 session 的 READY 投影；无投影时把现有有预算的 Ledger 历史转为单条过渡消息，并确保不重复注入当前请求。
- [x] 2.2 让 `ReActAgent` 预装工作记忆、续接当前 USER 与原生 ASSISTANT/TOOL 消息；在进入 SummaryAgent 前冻结主 ReAct 快照及增量基准。
- [x] 2.3 在整条工作流正常完成后只写本轮新增的 ReAct 消息；排除 SummaryAgent 的第二份终答、异常轮次与步数耗尽轮次，并保持既有 Artifact/结果输出路径。

## 3. 运行中压缩

- [x] 3.1 根据 master 的 `CompactionBudget`/`WorkingMemoryCompactor` 适配可配置输入窗口估算、旧 TOOL 正文微压缩及工具调用配对安全的 head/middle/tail 切分。
- [x] 3.2 参考 master 的 `CompactionPrompt` 和 `SessionContextCompactionServiceImpl` 实现摘要压缩、已有摘要迭代更新、受限超时、可恢复错误的本地降级与不可恢复错误的无改动回退。
- [x] 3.3 在每次主 ReAct 模型决策前触发检查；有效压缩时即时替换 READY 数据库投影、本轮消息和增量基准，并记录策略及前后统计。

## 4. 验证与交接

- [x] 4.1 定向测试原生消息恢复、Ledger 冷启动、跨 Run 不重复注入、requestId 幂等、压缩后仅追加后缀、失败/步数耗尽不写成功 turn。
- [x] 4.2 定向测试工具调用/TOOL 配对、微压缩、摘要与降级、旧 INVALID 消息保留、MySQL 替换事务及数据库失败降级。
- [ ] 4.3 在可用环境中执行 SQL 并做真实 ReAct 跨 Run、重启重载、长工具轨迹压缩续行及现有 Artifact/Live/Replay 回归；记录未能执行的外部验收条件。
- [x] 4.4 更新本阶段交接，分别记录已验证完成事实、阶段内未完成项及完成条件、范围外问题、已修复中间故障；校验 OpenSpec 与变更格式，供用户审核。
