## 1. Runtime Progress 协议与稳定身份

- [x] 1.1 审计 `runtime_event_ledger` 的 `runtime_event_id`、现有写入结果和 Runtime Event 序列化边界，补充“已提交事实身份不可变”的领域测试夹具。
- [x] 1.2 为 `ToolProgressPayload` 增加 `runtimeEventId`，为 `RuntimeEventDraft` 增加受限的显式稳定 event ID 能力；仅允许已持久化的 Rich Progress 使用该能力。
- [x] 1.3 调整 `RuntimeEventSessionRegistry`，使合法 Rich Progress 发布时复用持久化 `runtime_event_id`，并以稳定事实身份完成内存去重；保持普通 Runtime Event 的 UUID 和现有行为不变。
- [x] 1.4 扩展 Runtime Event HTTP/SSE DTO、Java mapper 与 TypeScript 类型守卫，正式接纳包含稳定身份和 presentation 的 `TOOL_PROGRESS`。
- [x] 1.5 为 Live 发布、重复事实、缺少稳定身份、普通工具终态不受影响等协议场景编写后端与前端契约测试。

## 2. DeepSearch History Replay 与来源关联

- [x] 2.1 扩展 `IRuntimeEventLedgerRepository` 和实现，以受控批量查询读取指定 Run / Tool Invocation 的已提交过程事实，按调用内 `sequence_no` 稳定排序并避免 N+1 查询。
- [x] 2.2 审计该查询的 MySQL 执行路径；仅在现有索引不足时添加带中文 COMMENT 的最小组合索引及对应 DDL 文档，不新增业务表或业务列。
- [x] 2.3 实现 `DeepSearchRuntimeReplayProjector`，复用或抽取受控 presentation 校验，将合法账本事实映射为带持久化稳定身份的内部 Progress 投影；拒绝暴露原始 `payload_json`。
- [x] 2.4 实现/扩展 Runtime Replay assembler，将同一 `toolInvocationId` 的 Progress 按调用内 sequence 插入 `TOOL_RESULT` 前，给最终 DTO 分配 Run 内全局 sequence，并在孤立事实时标记 `incomplete`。
- [x] 2.5 将 Runtime Event History 查询服务接入 Rich Progress 读取与 assembler，确保 Run、Session Conversation 和单 Run Replay 都消费同一时间线投影。
- [x] 2.6 补强 DeepSearch presentation 的受控 provenance 契约与 mapper 校验：候选、选源、抓取和 evidence 使用稳定 `sourceId` / `candidateSourceId` 关联；缺失新字段的历史行受控降级而不伪造关系。
- [x] 2.7 保留 `deep_search.artifact.v1` 过程事实与既有 `ARTIFACT_CREATED` 的 artifactId 关联，验证不创建第二套 artifact 账本或 metadata。
- [x] 2.8 为完整回放、同时间戳顺序、无效 payload、缺 provenance 的历史事实、孤立 Progress、artifact 关联和敏感字段排除添加后端测试。

## 3. 前端 Progress 展示

- [x] 3.1 扩展 `RuntimeEventApiDataSource`、`types.ts` 和 reducer，使 Live 与 History 的 `TOOL_PROGRESS` 能以稳定事实身份安全保存、替换和去重。
- [x] 3.2 新建或完善单一 DeepSearch presentation 适配器，为六类 `deep_search.*.v1` kind/schema 定义窄化数据模型和未知版本的受控降级，不解析工具名或原始 JSON。
- [x] 3.3 在运行过程摘要、Timeline `event-presentation` 和详情面板复用该适配器，展示来源候选、选源理由、抓取状态、受限证据、artifact 引用及完成摘要。
- [x] 3.4 实现 artifactId 关联折叠：`ARTIFACT_CREATED` 拥有主要产物卡片，`deep_search.artifact.v1` 仅展示对应过程状态，处理二者先后到达的情况。
- [x] 3.5 为合法各类 presentation、未知 kind/schema、无 provenance 降级、artifact 不重复卡片和 Live/History 相同展示增加 TypeScript / React 组件测试。

## 4. SSE 断线历史回补

- [x] 4.1 在 `RuntimeProvider` 区分主动取消与非终态 SSE 异常；异常时调用 `getRunReplay(runId)`，以 Replay 原子替换该 Run 已见事件并根据终态同步运行状态。
- [x] 4.2 实现回补后仍未终态的“已回补、连接已断开”状态，以及回补失败时保留已见事件的受控错误状态；不新增同一 Run 的 SSE 续订 API。
- [x] 4.3 为断开后完成、断开后仍运行、回补失败、主动取消不触发回补和 Progress 去重编写 Runtime Provider / reducer 测试。

## 5. 集成验证与交接

- [x] 5.1 运行受影响的 Java Domain / Case / Trigger 测试和前端测试，修复回归并确保新增或修改的 Java / mapper XML 使用正常多行格式、可审阅缩进和简体中文必要注释。
- [x] 5.2 使用真实 MySQL、中间件和 Python DeepSearch 服务执行一次真实 ReAct Run，记录 Live `TOOL_PROGRESS`、`runtime_event_ledger`、History Replay 与正式 artifact 的一致性证据。
- [x] 5.3 在验证环境模拟 SSE 非终态断开，确认已提交过程可被 History 回补、未提交内容不被伪造、同一 artifact 不重复显示。
- [x] 5.4 更新 `docs/deepsearch-rich-python-stage-handoff.md` 与前端交接文档，记录阶段 4 完成状态、稳定事件身份、回放/回补边界、首批 renderer 及后续“运行中 SSE 续订”非目标。
