## 1. 基线与数据迁移

- [x] 1.1 审核所有 LLM 记录与工具执行入口，确定“当前父 LLM invocation 标识”在运行时的唯一写入责任方，并记录兼容入口的降级规则。
- [x] 1.2 为 `tool_invocation_ledger` 新增可空 `llm_invocation_id`、必要索引和可重复执行的中文迁移 SQL；不得修改或删除历史完整 payload。
- [x] 1.3 扩展 Tool invocation 领域实体、PO、MyBatis mapper、MySQL/内存仓储与查询条件，使父 LLM invocation 标识可完整写入和读回。
- [x] 1.4 为新关联字段补齐数据库字段中文注释、领域中文注释和历史记录为空的兼容语义。

## 2. 执行关联与批量读取

- [x] 2.1 调整 LLM 记录和 ReAct/工具执行链路，在一次 LLM 决策完成落账后将其 invocation 标识传递给后续 tool invocation 记录。
- [x] 2.2 保证同一父 LLM 下的串行、并行、失败和重试工具调用均保留正确关联、toolCallId 与稳定分发顺序。
- [x] 2.3 新增执行结构领域读取模型和 repository 批量查询端口，按 session/run 一次性读取 run、LLM、tool、artifact，消除 memory 提取中的逐 run 完整视图查询。
- [x] 2.4 实现稳定排序和关联组装：run、LLM cycle、tool invocation、artifact 的顺序必须在相同事实集下确定。
- [x] 2.5 实现历史兼容读取：仅在完整 payload 的 toolCallId 可唯一证明时标记推断关联；其余工具保留 orphan 与关联缺失标记。

## 3. 结构化 Session Memory

- [x] 3.1 重构 Ledger memory 提取器，使其消费执行结构读取模型，并排除当前 run、限制历史范围且优先保留近期可解释 run。
- [x] 3.2 定义 session memory 的来源化候选模型，区分 run 结论、LLM cycle、tool observation、失败、artifact 与 Redis 短期问答，保留来源指针和完整事实可用状态。
- [x] 3.3 从完整 LLM/tool payload 构建候选；历史 payload 缺失或解析失败时才回退摘要，并增加可观测降级日志。
- [x] 3.4 收紧候选选择规则：避免将所有 LLM 自由文本当作重要事实，按近期、来源类型、失败价值、重复内容和预算优先级选择 session history。
- [x] 3.5 让 artifact memory 输出稳定 artifactId 或 storageKey、名称、用途摘要和按需读取线索；禁止将 artifact 正文写入 memory prompt。
- [x] 3.6 调整 MemoryFacade/预算策略，使 Redis 短期记忆、Ledger session memory、当前 run 工作记忆分区合并并去重，且超预算不影响 Ledger 原始事实。
- [ ] 3.7 回归 ReAct、Workflow、Auto、Flow 与 Fixed 正式入口的 memoryPrompt 注入，确保原始 task 不被 memory 回写污染。

## 4. 执行历史回放

- [x] 4.1 定义 `ReplayFactBundle`、`ReplayEvent`、事件类型和来源指针等领域模型，明确这是展示型事实投影而不是工具重放执行器。
- [x] 4.2 实现通用 `ReplayProjector`，按执行结构生成有序的 LLM、tool result、artifact、final result 与 run failure 事件。
- [x] 4.3 实现默认工具 projector：受控输出工具名、参数、llmObservation 或错误信息，并附带真实可见 artifact refs。
- [x] 4.4 接入现有 Artifact 最终选择与受控回退规则，过滤 deleted、internal、legacy pseudo artifact 和不可寻址对象。
- [x] 4.5 为最终结果缺失、run 失败、关联缺失和空历史实现可读 fallback event，并保留降级来源标记。
- [x] 4.6 定义并接入 `ToolReplayProjector` registry；未注册工具走默认 projector，暂不创建无真实业务支撑的 rich tool 专用 projector 或专表。
- [x] 4.7 新增 session/run 回放领域服务，复用执行结构读取与 projector；本次不增加 Controller、SSE/WebSocket 或前端代码。

## 5. 测试、迁移验证与文档

- [ ] 5.1 增加新 LLM→多 tool、并行/失败 tool、非 LLM 工具和历史 orphan tool 的关联写入与读取测试。
- [ ] 5.2 增加批量执行结构读取测试，验证排序、artifact 归属和不产生逐 run N+1 查询路径。
- [ ] 5.3 增加 session memory 测试：完整 payload 优先、旧摘要降级、当前 run 排除、Redis 分区、重复候选、失败经验、artifact 可发现性和预算裁剪。
- [ ] 5.4 增加主链路 memory 注入测试，验证 ReAct 与至少一个非 ReAct 执行入口实际将 memoryPrompt 呈现给模型请求且不污染原始用户 task。
- [ ] 5.5 增加 replay projector 测试：正常 run、多个 cycle、普通工具、artifact 显式/回退选择、失败结论、缺失最终结论和 legacy orphan tool。
- [ ] 5.6 增加真实 ReAct 跨 run 回归测试，验证上一 run 的结构化历史和 artifact 读取线索能在下一 run 被模型看见，同时不向 prompt 注入 artifact 正文。
- [ ] 5.7 执行迁移幂等验证、相关测试编译/实际测试、`git diff --check`，并更新 Ledger 交接文档中已完成与仍属长期演进的边界。
