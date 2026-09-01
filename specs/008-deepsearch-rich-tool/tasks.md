# 任务：DeepSearch Rich Tool 稳定性交付

**输入**: [spec.md](spec.md)、[plan.md](plan.md)、[research.md](research.md)、[data-model.md](data-model.md)、[contracts/deep-search-result.md](contracts/deep-search-result.md)

## Phase 1：协议与配置基础

- [x] T001 在 `app/deepsearch/models.py` 定义终态处置、交付模式和范围指纹字段；所有最终结果都可安全序列化。
- [x] T002 在 `app/research/settings.py` 与配置模板中增加 Writer 专属、有边界的执行配置，不改变普通节点策略。
- [x] T003 在 `app/research/llm_client.py` 与 `app/research/stages.py` 提供小而明确的阶段执行策略入口，使 Writer 能使用独立 timeout、重试与输出限制。
- [x] T004 补充 Python 协议/配置测试，验证不泄露敏感字段且默认 Writer 时限显著高于普通节点。

## Phase 2：Python 计划恢复与检索入口

- [x] T005 重构 `EvidenceCollectionService._plan`：所有可恢复 Planner 校验失败进入一次语义修复，而不是只有覆盖缺失。
- [x] T006 实现保守确定性计划编译器：从主题、问题、域偏好和预算生成覆盖所有问题的合法查询；删除旧的“计划无效即对外失败”分支。
- [x] T007 为空/重复查询、无效索引、策略缺失、维度不匹配、覆盖缺失和模型结构失败添加回归测试，断言工作流至少进入搜索阶段。

## Phase 3：Python Writer 正式交付

- [x] T008 重构 `WriterNode`：首轮富证据写作、缩小输入重试和确定性 evidence-only report 三段式交付。
- [x] T009 更新 `DeepSearchService`：Writer 降级仍是正式终态，artifact 包含 citations、URL、quote、问题映射、覆盖、限制和交付模式。
- [x] T010 增加 Writer 超时后成功、全部尝试失败、零证据和 artifact 保存失败的回归测试；删除“最终研究写作未完成”这类误导性用户文案。

## Phase 4：终态收敛与 Java Rich Tool 契约

- [x] T011 在 Python 运行终态计算 `deliveryDisposition`、`researchScopeFingerprint`、`deliveryMode` 和安全 presentation summary；严格区分内部降级与调用方动作。
- [x] T012 更新 Java `DeepSearchFinalResult` 与 `DeepSearchTool` 读取上述契约，按处置语义产生 observation，并保留既有 Tool Invocation ledger 责任。
- [x] T013 在 `DeepSearchTool` 实现同 Run、同范围的专属防重复；优先复用已有 `AgentContext` 当前运行事实，不改普通工具适配器和全局 ReAct。
- [x] T014 增加 Java 单元测试：完整终态、带限制终态、调用方动作、不可恢复失败和同 Run 重复调用。

## Phase 5：验证与清理

- [x] T015 删除被新终态策略取代的冗余分支、无效旧文案和不再使用的兼容逻辑；保留的兼容代码必须有实际调用者。
- [x] T016 运行 Python 相关测试及完整 pytest、Java 定向测试/编译和 `git diff --check`；记录无法在无外部 Provider 环境验证的手工验收项。

## 依赖顺序

`T001-T004 -> T005-T007 -> T008-T011 -> T012-T014 -> T015-T016`

Python 的计划和 Writer 先稳定，再由 Java 消费最终契约。Replay、前端和进度 ledger 明确不属于这份任务。

## Phase 6：模式化交付与调用推进语义

- [x] T017 更新 `specs/008-deepsearch-rich-tool/spec.md`、`plan.md`、`data-model.md` 和 `contracts/deep-search-result.md`：固化 quick/standard/deep 对外模式、固定模式预算、`researchOutcome` 与 `callerAction` 契约。
- [x] T018 在 `ai-agent-station-study-tools-python/app/deepsearch/models.py` 收紧 Rich API 公开请求，移除查询和内部预算字段，只保留业务范围与研究模式。
- [x] T019 在 `ai-agent-station-study-tools-python/app/research/evidence_collection.py` 实现模式预算内的计划合并/压缩，使超预算的模型计划直接被工具内部修复而非触发失败或必经 LLM 修复。
- [x] T020 在 `ai-agent-station-study-tools-python/app/deepsearch/service.py` 分离工作流完成与证据结果，为所有成功保存的证据包返回可推进终态，保留严格证据校验。
- [x] T021 在 `ai-agent-station-study-tools-python/app/deepsearch/service.py` 和 `app/tools/search_provider.py` 补充 Provider 失败的调用方动作分类，让可用的部分结果优先交付。
- [x] T022 在 `ai-agent-station-study-domain/src/main/java/com/flocier/domain/agent/runtime/agent/tool/rich/deepsearch/DeepSearchFinalResult.java` 和 `DeepSearchTool.java` 消费 research outcome/caller action，产生防自旋、能推进后续 report 的 ReAct observation。
- [x] T023 在 `ai-agent-station-study-tools-python/app/tests/` 与 Java 测试中覆盖：多问题 quick 压缩、拒绝对外预算、有限/不足证据的 completed 交付、Provider action 分类和 Java observation/防重。
