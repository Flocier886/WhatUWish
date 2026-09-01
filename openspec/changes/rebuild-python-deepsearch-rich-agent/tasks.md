## 进度

- [x] 1. 定义独立 Rich Tool 领域模型与执行基础
- [x] 2. 重构研究工作流、阶段 prompt 与证据包产物
- [x] 3. 实现 Python SSE API、事件流与取消
- [ ] 4. 完成迁移兼容、测试与文档

## 1. 定义独立 Rich Tool 领域模型与执行基础

- [x] 1.1 审计现有 `app/deepsearch`、`app/research`、`app/runtime` 和 `app/tools/deep_search.py` 的公开对象，标记可复用研究核心与只属于旧通用工具协议的包装逻辑。
- [x] 1.2 新增独立的 `DeepSearchStartRequest`、`DeepSearchEvent`、`DeepSearchResult`、`DeepSearchArtifactDescriptor`、阶段/状态枚举与受控错误模型；使用中文 docstring，禁止导入 Java 对应的 Python tool response 模型。
- [x] 1.3 新增 `DeepSearchExecutionContext`、取消令牌和线程安全事件发布器；确保 `executionId` 是不透明关联值，未提供时可由 Python 生成。
- [x] 1.4 将 artifact storage 的分区依赖从 Rich API 对 `ToolContext` 的直接依赖中解除，新增通用 `ArtifactStorageScope`；保留旧工具通过兼容转换使用现有 storage 的能力。
- [x] 1.5 为独立模型、输入预算收紧、事件字段限长、取消令牌和 artifact storage scope 编写单元测试。

## 2. 重构研究工作流、阶段 prompt 与证据包产物

- [x] 2.1 将现有 DeepSearch 的计划、筛选、核验、覆盖审查和缺口驱动多轮迭代重构为可注入事件发布器与取消令牌的单一研究核心；Planner 只执行一次，后续轮次不得重新分解原始主题，确保不复制旧工作流。
- [x] 2.2 将 Prompt 作为节点核心业务实现重构：为 Planner、Source triage、Grounding、Coverage、Evidence package writer 分别建立可单独审查的模板/构造函数；每份 Prompt 必须覆盖系统边界、唯一任务、输入字段语义、研究方法、质量门槛、反例、输出契约和提交前自检，禁止保留泛化短 prompt 或在 service/client 中散落字符串。
- [x] 2.3 实现质量优先的 `researchDepth` 轮次策略并强化 Planner、Source triage、Grounding、Coverage 的结构化校验：`quick` 最多 1 轮、`standard` 最多 2 轮、`deep` 最多 3 轮；调用方参数只能收紧上限。每个后续查询必须引用上一轮有效 `gapId`，并由 Python 校验问题归属、缺口类型、查询理由、预算和去重；最终轮只记录限制，不得继续循环。
- [x] 2.4 将旧 `deep-search-report.md` 的语义替换为 `research_evidence_package`，使其保存研究事实、来源、证据、限制与覆盖审查，而不充当最终交付报告。
- [x] 2.5 在每个产品级阶段后发布规范事件；确保内部 prompt、原始响应和网页正文只在 Python 内部处理，不泄漏到事件或产物摘要。
- [x] 2.6 为 Prompt 增加双层质量回归：模板测试验证每个节点不可替代的研究方法/禁止规则；工作流反例测试验证模型输出即使 schema 合法但违反来源互补、引用定位、限定语、冲突或补查边界时，仍会被 Python 拒绝、收紧或标记限制。
- [x] 2.7 为质量反例、部分搜索/抓取失败、无证据、模型 schema 修复失败、取消和 artifact 保存失败补充工作流测试；覆盖 `deep` 的第三轮补查、证据充分时的提前收束、最终轮剩余缺口记录、无效/重复/无关 `gapId` 补查被拒绝等场景；真实模型验收不得以“返回 JSON”替代研究质量评分。

## 3. 实现 Python SSE API、事件流与取消

- [x] 3.1 在 FastAPI 新增 `/api/v1/rich-tools/deep-search/stream`，独立于通用 `/api/v1/tools/execute` 路由；请求和响应均使用 Rich Tool 领域模型。
- [x] 3.2 使用后台执行线程与异步队列实现真实阶段流；不允许在研究完成后一次性回放内存事件来冒充实时输出。
- [x] 3.3 实现 SSE `progress`、`artifact`、`result`、`error` 事件编码，验证 `eventId`、`sequence`、schemaVersion、终态和错误语义。
- [x] 3.4 实现客户端断开检测和取消传播，确保取消后不再启动新的 LLM、网络或 artifact 副作用；已完成 artifact 保持可读且事件语义一致。
- [x] 3.5 编写 ASGI 集成测试，验证中间阶段先于最终结果到达、artifact 只在原子发布后到达、错误与取消有单一终态事件。

## 4. 完成迁移兼容、测试与文档

- [x] 4.1 将遗留 `app/tools/deep_search.py` 收敛为只调用新研究核心的临时最终结果包装，删除重复的 prompt、artifact 和工作流组装逻辑。
- [x] 4.2 明确旧工具 registry 和 Java 端同步配置仅为 Java 第二阶段前的迁移兼容；在代码注释与交接文档中写明后续删除条件，避免误认为两条正式入口。
- [x] 4.3 更新 Python README / DeepSearch 设计文档：独立 API、配置、事件安全边界、artifact 语义、取消和本阶段未实现的 Java/Replay/前端职责。
- [x] 4.4 运行 Python 全量测试和新增 API/质量回归；对遗留包装做最小兼容测试，确认没有 Java 领域字段回流到 Python Rich API。
- [ ] 4.5 使用已配置的真实搜索与研究 LLM 执行至少三类人工验收任务：时效研究、存在冲突的主题、证据不足主题；保存不含密钥、完整 prompt 或原始网页正文的验收摘要。
