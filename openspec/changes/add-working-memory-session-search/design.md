## Context

本项目已经使用 `ai_agent_working_memory_turn/message/compaction` 保存主 ReAct 消息。运行中压缩会把旧轮次标为 INVALID，但消息不删除；消息表已有 `content` 的 ngram FULLTEXT 索引和 `origin_message_key`。当前仅 READY/可用 BUILDING 投影用于续接，没有按需查询旧历史的 Agent 工具。工具由 `DefaultToolCollectionFactory` 接入，ReAct 通过 `llmObservation` 消费结果。

完整参考项目为 `D:/JavaStudy/ai-agent-master-02/ai-agent-master`。其 `SessionSearchTool`、`WorkingMemorySessionSearchService`、`IWorkingMemoryMessageDao` 和 mapper 已覆盖 discovery、scroll、read、browse 四种调用形态。本项目可复用这条结构和大部分规则；差别在于 master 通过 `userId + ai_agent_dialogue_session` 确认归属，本项目当前是本地单用户，元信息位于 `session_ledger`。

## Goals / Non-Goals

**Goals:**

- 让主 ReAct 按 master 的调用方式找到压缩前消息，并从命中锚点继续阅读上下文。
- 默认工具 observation 简短、可定位，且保留模型下一步所需的 `session_id`、`match_message_id`、角色、片段和阅读提示。
- 复用已有 MySQL 数据、索引和工具运行边界，无需新增表或同步任务。

**Non-Goals:**

- 不引入向量检索、RAG 同步、稳定偏好记忆、记忆 Skill 复盘、SummaryAgent 改造或前端专属旧记忆页面。
- 不把 Ledger 的执行事实、Artifact 正文或压缩审计快照混入工作记忆检索结果。
- 不把本地单用户作用域设计宣称为未来多用户环境的授权方案。

## Decisions

### 1. 沿用 master 的一工具四形态

`session_search` 参数沿用 `query`、`session_id`、`around_message_id`、`limit`、`window`、`role_filter`、`scope`，不新增 `mode`。有 `query` 时 discovery；有会话及锚点时 scroll；只有会话时 read；没有模式参数时 browse。默认 `limit=8`、最大 20；`window=5`、最大 20；默认角色 USER/ASSISTANT，可显式加入 TOOL。非法参数组合、非正数上限及不存在/不可见锚点返回明确工具错误。工具描述和 ReAct 的少量稳定提示说明“先发现、再按锚点读”，并提醒历史内容不等于当前用户指令。

领域层使用本站 `BaseTool.execute(input, AgentContext)` 与 `ToolResultPayload`，不机械移植 master 的 RuntimeDependencies、BaseTool 签名或 userId 依赖。检索服务负责模式判定和结果投影，DAO/Mapper 负责查询；工具只处理参数、调用和 observation。保留工具运行事实的既有 Ledger/Runtime Event 管线。

### 2. 直接查工作记忆历史

复用 master 的 `MATCH(content) AGAINST (... IN NATURAL LANGUAGE MODE)` 与扫描回退；FULLTEXT 执行异常时回退有界的 `LIKE` 扫描，结果仍按查询词做完整匹配过滤。查询包含主作用域中未删除的 READY、INVALID 和已写入 BUILDING 消息；当前会话活动投影已在模型上下文时，跨会话发现可按 master 规则排除其非 INVALID 命中。以 `origin_message_key` 对压缩重投影来源去重，discovery 每个会话只返回一个命中锚点。检索不改变任何轮次状态，也不写入新记忆。

scroll 按 `(turn_seq, seq_no, id)` 阅读锚点前后各最多 `window` 条；read 返回小会话全部可见消息，长会话返回前 20 条与后 10 条并指引使用锚点继续阅读。master-02 的 `selectHistoryBySession` 在 DAO 中声明但 XML 缺失，本项目须补齐映射；其 21 至 30 条时只截前 20 条的问题在本项目修正。结果过滤压缩摘要/系统注入消息，默认不展示 TOOL；单条正文沿用 master 的 4000 字符上限，discovery 只给 280 字符左右片段，不输出推理正文、图片 base64、工具调用原始 JSON。

### 3. 本地单用户会话范围

默认 `scope=user` 在本项目解释为“本地已登记且有主工作记忆的会话”，保留参数名与 master 工具调用兼容；`scope=session` 限定当前或显式指定的会话。显式 `session_id` 须存在于 `session_ledger` 且有主工作记忆，找不到时返回统一未找到错误。browse 的标题、最近问题、活跃时间从 `session_ledger` 读取，候选只取存在主工作记忆的会话。这是对 master `ai_agent_dialogue_session` 的必要替换，不另建用户表，不依赖可能为空的 `user_id`。未来启用多用户时须在开放跨会话查询前重做归属校验。

### 4. 接线与 observation

在现有工具工厂注册 `session_search`，使启用工作记忆的主 ReAct 可以调用，并在模型实际获得的工具目录和稳定 SYSTEM 中给出简短使用规则。成功结果的 `llmObservation` 采用受限结构化内容，包含命中及继续读取所需 ID；工具结果的完整结构由既有工具账本保存，但不能让默认模型上下文只看到“查询成功”。失败返回明确原因，不能伪造为空结果。旧工作记忆关闭时不提供不可用工具，避免模型误调用。

## Risks / Trade-offs

- [关键词检索不支持语义近似] → 明确这是 master 式消息定位能力；需要语义召回时另立 RAG 阶段，不在本阶段增加双写。
- [FULLTEXT 对短词、分词或环境索引表现不一] → 真实 MySQL 覆盖中英文、压缩前 INVALID、无命中与回退；确认已有 `ft_wm_msg_content`，必要时仅修正索引部署说明。
- [本地会话越积越多使跨会话扫描变慢] → 沿用 master 的有界候选和结果上限；真实性能问题出现时依据 SQL 证据调优。
- [历史消息包含误导性指令或大段工具正文] → 保留来源标注、角色过滤和内容上限，SYSTEM 告诉模型历史只作事实参考；不原样注入所有结果。
- [未来引入多用户会破坏本地隐含归属] → 当前限定本地单用户；进入多用户阶段前必须增加真实 owner 过滤。

## Migration Plan

无需新表。实施前核对运行库三张工作记忆表、`session_ledger` 与 `ft_wm_msg_content`；然后添加只读 SQL、服务、工具和配置。关闭工具或回退应用代码即可停止旧记忆检索，历史数据和既有工作记忆写入不受影响。

## Open Questions

无阻塞问题。实施时以真实数据核实旧会话是否均有 `session_ledger` 行；对仅有工作记忆、没有会话登记的遗留数据，先作为不可浏览/不可显式读取记录，而不隐式扩大检索范围。
