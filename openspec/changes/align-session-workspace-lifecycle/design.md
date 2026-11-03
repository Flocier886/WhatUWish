## Context

新版 master 的 `WorkspaceService.resolveAndEnsureRoot(sessionId)` 在同一会话中复用 `skilloutput/{sessionId}`，当前轮附件由 `WorkspaceSessionFileMaterializer` 加入该目录，`workspace_*` 在后续轮次仍能发现文件。它只把本轮附件清单写入用户消息，不反复注入全部历史文件。本项目已有会话级 `conversation_file` 和每轮 input Artifact，但 `RunWorkspaceService` 每次创建 `run-*` 并在 finally 删除；`MaterialFileAccessResolver` 还要求 `inputs/` 属于本轮清单。前一变更已经让 Java/Python 共享工作区路径，本变更沿用该合同。

## Goals / Non-Goals

**Goals:** 稳定的会话目录、跨轮发现与编辑、材料工具读取旧文件、软移除后的撤销、已登记 Artifact 的历史快照、可解释的目录回收。

**Non-Goals:** 重建上传表或 Artifact Ledger、把全部会话文件注入每轮 prompt、让 Python 查询业务库、迁入 master 的 ZIP 下载/Skill 虚拟目录、自动恢复旧 Run 已删除且未登记的临时文件。`workspace_register` 显式交付策略暂不改变；master 的 `workspace_write/edit` 自动登记是另一个产品差异。

## Decisions

1. **以会话为工作区身份。** 基于可信 sessionId 解析稳定目录，`prepare` 创建/复用 `inputs/`、`outputs/`，`finish` 仅清空当前 AgentContext 属性。保留现有路径检查、大小预算与 Java/Python 同路径部署要求。目录不以 runId 命名；不因某轮失败而删除已存在的会话文件。相比继续逐轮重建，此方案直接沿用 master 的工作区职责。
2. **fileIds 只代表本轮明确引用。** 仍对 selected fileId 做 READY/归属验证、原始字节物化与每轮 input Artifact 登记。以 fileId 形成稳定输入路径，存在时核验而不覆盖；此前进入工作区的 READY 输入与 `outputs/` 可由 workspace 工具发现。当前轮 prompt 只列本轮选中项，同时说明会话工作区可按需列举。旧上传若从未选用，不自动批量物化。
3. **材料路径与工作区路径使用同一会话范围。** Java 继续解析相对路径并注入 workspaceRoot，Python 直接读写。`inputs/` 的有效性按会话文件记录和实际工作区文件核对，不再强制要求当前 runId 的 input Artifact；`outputs/` 使用会话工作区现存文件。Artifact ID 仍按现有同会话、visible、未删除条件解析，必要时物化到独立缓存；缓存不能在 Artifact 删除后形成旁路。
4. **原件和工作副本分开。** 上传原字节和 input Artifact 仍不可变；Agent 编辑/材料改写使用 `outputs/` 的可持续工作副本。对文本输入的 `workspace_edit` 可首次复制到 `outputs/` 再编辑，并明确返回新路径，避免用户手工重写全文。材料工具现有的输入改写复制行为继续使用。已登记 Artifact 仍按 Run、内容哈希形成不可变快照；后续修改同一路径需再次登记才能产生新交付版本。
5. **移除和回收。** 会话文件软移除后，工作区输入副本不得再被 workspace 或材料工具读取；移除入口尽力删除副本，运行准备和读取边界再次按元数据核验。会话过期后由目录维护清理无活动 Run 的会话目录，失败记录并可重试；已登记 Artifact 不随目录删除。现存旧 Run 临时目录保持原有清理记录，旧已登记输出可继续通过 Artifact ID 按需物化，未登记且已删除的临时文件不可恢复。
6. **同会话并发写入先采用单活动 Run。** 共享目录使两轮写同一路径可能互相覆盖；同进程内对同一 sessionId 的第二个 Run 明确拒绝，Run 结束释放占用。跨实例部署须共用会话级分布式互斥或只将会话路由到单实例；本项目当前单 Java 实例验证不伪称覆盖分布式并发。

## Risks / Trade-offs

- [持久目录增长] → 沿用工作区文件/总量限制，增加过期目录回收；无活动 Run 时才删除。
- [软移除后遗留副本] → 读取时复核会话状态，删除仅作物理清理；目录列举不得把失效输入作为可用项。
- [旧 Run 输出无法列举] → 已登记 Artifact 仍能按 ID 使用；不批量复制所有历史产物到新目录。
- [同路径后续修改改写历史] → Ledger 只指向登记时的不可变内容对象，工作副本不作为历史权威内容。
- [Java/Python 分机目录不一致] → 继续要求共享卷同绝对路径；明确失败，不回退到字节桥。

## Migration Plan

新代码同时部署 Java/Python 兼容版本，配置持久共享目录并保留已有 `conversation_file` 与 Artifact 数据。旧会话第一次运行时创建会话目录；本轮选中附件物化，旧输出可通过 Artifact ID 再使用。无需数据库迁移。回滚前保留会话目录和数据库；旧 Run 版只使用自己的临时目录，不会改写会话目录，回滚后不自动删除已生成文件。
