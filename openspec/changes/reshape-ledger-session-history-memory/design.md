## Context

`formalize-ledger-memory-replay` 已提供 `ExecutionLedgerReadService` 及其 `Run -> LLM -> Tool -> Artifact` 层级视图，也已完成原始 request/response payload 的完整持久化。当前 `LedgerMemoryExtractor` 却在渲染前把这些关联拆为 run 摘要、事实、任务和 artifact 四类列表，再以较小的 2200 字符预算平铺输出。模型能看到零散事实，却看不清一次决策为何发生、工具结果如何影响后续决策。

隔壁 master 的 session history 以连续 Run/Cycle 叙事组织，方向正确；但其所谓 token 预算实际是字符近似计数，且在超长 Run 上直接截取字符串。本项目需要沿用连续历史和按 Run 选择的原则，同时避免误导性的 token 命名、无语义截断及 Redis 早期问答对 Ledger 历史的污染。

约束如下：Ledger 仍是完整历史事实，artifact 正文不能进入 prompt，Python 工具不得直接访问 Ledger；Redis 早期记忆可继续存储但不属于本版本 Agent 的 memory prompt；本次不引入 tokenizer、向量检索或长期记忆体系。

## Goals / Non-Goals

**Goals:**

- 让 `memoryPrompt` 呈现连续、可追溯的 session 执行历史，保留 Run、LLM Cycle、工具观察和 artifact 的因果顺序。
- 以明确的字符预算控制 prompt，大幅提高默认容量，并优先完整保留最新 Run。
- 在淘汰较早 Run 时，额外保留有限且不重复的 artifact 与失败经验索引。
- 只使用 `ExecutionLedgerReadService` 的批量结构读取，保持 memory 和 replay 对同一事实结构的理解一致。
- 让所有正式 Agent 入口继续通过统一的 `memoryPrompt` 消费该历史，不将历史回写入 task 或当前运行时消息列表。

**Non-Goals:**

- 不修改 Ledger 原始 payload、artifact 文件内容或 artifact 存储生命周期。
- 不把 Redis 短期问答、用户偏好、RAG、向量检索或跨 session 长期记忆并入本次 prompt。
- 不新增 tokenizer 依赖、前端展示接口、SSE/WebSocket 或 replay 的新事件类型。
- 不为尚不存在的 rich tool 预置专用 memory 表或专用模型。

## Decisions

### 1. 以连续 Run Block 作为主 memory，而非按字段类型平铺

新增仅用于 memory 投影的层级模型或等价内部结构：session history 包含有序 Run；每个 Run 包含状态、结论、失败信息及有序 Cycle；Cycle 包含 LLM 决策/响应、其工具调用及各工具关联 artifact 引用。渲染时保持这些边界，例如 `Run -> ReAct Cycle -> 工具 -> observation -> artifact`。

选择该方式是因为 LLM 需要理解动作的因果链，而不是分别阅读所有工具结果。它复用 `ExecutionLedgerReadService` 的关联，不要求 memory 层再推断父子关系。当前平铺候选对象将被收敛或替换，避免同一事实在多个列表中重复占用预算。

备选的“保留平铺摘要并额外附加连续文本”被拒绝：两份主历史会重复、争夺预算，且会产生不一致的重点。

### 2. 字符预算按 Run、Cycle、字段逐级降级

配置名称必须显式表达字符单位，例如 `memory.ledger.max-history-chars`，默认值为 `12000`。提取器先从完整事实构造逻辑 Run Block，再按从新到旧的顺序选择完整 Block。超过预算时淘汰更早的完整 Run，而非切断其字符串。

若最新单个 Run 自身超过预算，按以下确定性顺序降级：移除最早 Cycle 的普通 LLM 文本，压缩剩余 Cycle 的 LLM 文本，再压缩工具参数；工具 observation、显式失败原因与 artifact 引用优先保留。每个压缩动作都必须在语义边界上完成，并使用可识别的“已省略”标记，不得对任何文本作裸 `substring` 截断。字段级文本压缩仅影响 prompt 投影，绝不改写 Ledger payload。

备选的固定“最近 N 条事实”被拒绝：它会再次破坏 Run 连续性。备选的 tokenizer 被延后：当前没有统一 tokenizer 基础设施，伪 token 计数会使配置语义不可信。

### 3. 旧历史只产生 artifact/失败索引

只有在已有 Run 因预算被淘汰后，才从这些被淘汰 Run 中提取补充索引。索引只包括仍可读、可复用 artifact 的稳定引用，或带有明确错误原因和来源的失败经验。索引必须检查已保留 Run Block 中的 artifactId、toolInvocationId、错误来源，避免重复。

普通 LLM 文本、泛化任务推进话术和 artifact 正文不得进入补充索引。补充索引不是第二份历史，只是让模型能发现较早但仍具价值的资源和已验证失败路径。

### 4. Ledger history 是 memoryPrompt 的唯一来源

`MemoryFacade` 仍可保留对 Redis 的写入或供旧调用方使用的读取接口，但构建 `AgentContext.memoryPrompt` 时必须只返回 Ledger 连续历史。空 Ledger 历史时返回空 prompt，而不是回退注入 Redis 问答。

选择完全隔离而非合并去重，是因为 Redis 数据属于早期、不受同一事实与来源约束的短期功能；混入会造成来源不透明和上下文污染。未来若要融合，必须在长期 memory/RAG 版本中定义独立检索、置信度、权限和预算策略。

### 5. artifact 仅作为可按需读取的引用

Run Block 和补充索引只渲染 artifactId、名称、类型、用途摘要、storageKey/storageRef 或可用读取线索。文件正文、大型结构化输出和二进制内容保持在 artifact storage 中，由既有读取工具按需提供给 LLM。

这与 artifact runtime 的职责一致：memory 用于发现与决策，artifact reader/tool 用于读取实际内容。将正文直接写入 memory 会同时导致预算失控和上下文污染。

## Risks / Trade-offs

- [12000 字符仍只是容量近似，无法与模型 token 上限精确对齐] -> 配置明确为字符，保留统一预算策略接口，未来 tokenizer 接入后可替换计数实现。
- [单个最新 Run 过大时，早期 Cycle 会被省略] -> 降级优先保留 observation、失败和 artifact，且用结构化省略标记提示模型历史不完整。
- [旧历史索引可能放大无价值失败信息] -> 仅接受有明确错误原因、稳定来源且未重复的条目，并设定独立的小数量/字符上限。
- [Redis 旧调用方依赖 MemoryFacade 的合并结果] -> 保留 Redis 存储和兼容接口，调整范围仅限 Agent 的 `memoryPrompt` 组装；增加覆盖该行为的回归测试。
- [旧 Ledger 数据缺少完整 payload 或明确关联] -> 使用已有 `INFERRED`/`ORPHAN` 语义降级，不伪造 Cycle 关系，并以摘要作为受控 fallback。

## Migration Plan

1. 新增字符预算配置并保留旧配置的兼容读取或明确迁移映射，避免部署后因缺配置导致 prompt 为空。
2. 将 `LedgerMemoryExtractor` 改为构造并渲染连续 history；移除不再作为最终 prompt 主体的平铺候选选择逻辑。
3. 调整 `MemoryFacade`，让 `memoryPrompt` 只消费 Ledger history，同时不删除 Redis 的已有存储能力。
4. 用单元测试覆盖 Run/Cycle 连续性、预算降级、旧历史索引、完整 payload fallback、artifact 正文隔离和 Redis 隔离；再用真实跨 Run ReAct 验证模型看到的 prompt。
5. 若上线后发现历史 prompt 质量问题，可仅回退 renderer/budget 策略至上一版，Ledger 表和原始事实无需迁移或回滚。

## Open Questions

- 默认 `12000` 字符是否需要按 Agent 类型独立覆写；本次先采用全局默认并保留配置覆盖能力，待真实多轮任务测试后再决定。
- 失败经验的价值判断先以执行失败和明确 error 为准，还是需引入更多业务级分类；本次不引入猜测性分类。
