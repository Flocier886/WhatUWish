# Agent 评测集扩展设计

> 日期：2026-11-21。定位：在 `add-agent-evaluation-suite` 首切片之后，把评测从“可运行底座 + 少量真实用例”扩展为可持续、可回归、能覆盖真实产品能力的套件。
> 本文件只设计评测，不修改生产代码。产品问题统一登记在 `docs/eval-known-issues.md`。

## 0. 当前进度

- 已实现 `EnvironmentProbe`：runtime agents、Python、MinIO、RAG/ES、MySQL、Redis、pgvector 的基础预检已接入 runner。
- 已实现 Live/Replay payload 断言：`run_completed_artifact_ids_equal`、`replay_artifact_visibility_equals_live`、`replay_payload_contract_equals_live`，并在真实 smoke 中验证。
- 已修复 `answer_cites_sources` 只认 `[n]`/URL 的窄口径，支持 case 级 `patterns`。
- 已实现多 Run 用例：`input.turns` 在同一 session 内顺序执行，trace 保留 `runs[]`；Memory 两轮真实运行通过。
- 已实现多 Session 用例：`input.sessions[]` 为每个 `sessionKey` 创建独立真实 sessionId；`session_isolation` 断言验证源会话可见秘密、目标会话不泄漏，且两个 key 不得共享 sessionId。
- 已实现 embedding provider 可选主动探测，可识别 429/配额问题。
- 已实现可选 `HttpRubricJudge`：要求 JSON 分数和非空 evidence，真实运行已产生 0.9/1.0/0.75 等质量分；证据写入报告。
- 最新真实 capability：Memory `PASSED / 1.0`；answer-summary-quality `PASSED / 1.0`（3 次重复）；robustness-directory-boundary `PASSED / 1.0`（2 次重复）；RAG `EXPECTED_FAIL / 0.86`；DeepSearch `EXPECTED_FAIL / 0.25`；整体 `3 PASSED + 2 EXPECTED_FAIL + 0 FAILED`，flake 0。
- provider 主动探测验证：30 秒下仍返回 429，RAG `BLOCKED`，Memory `PASSED / 1.0`；环境缺失分类已跑通。
- DeepSearch 真实运行：Artifact 交付成功，但答案无可解析引用、judge 从 0.35 降到 0.25；已登记 `KI-DEEPSEARCH-001` 并转为 `expected-fail`。
- 已实现 suite 选择器：`suite`、`capability`、`priority`、`status`、`tags`、`caseId` 过滤；CLI 支持 `--list`、`--run-planned` 等参数。
- 已实现重复运行与 flake 统计：按用例 `repeat` 与全局 repeat 取较大值，输出 `flake.json`/`flake.md` 和逐次 attempt 报告。
- 已把环境探测结果写入 `results.json` 和 Markdown 报告；失败分类覆盖 `product-defect`、`contract-drift`、`environment-missing`、`model-variance`、`case-defect`。
- 已增加引用证据断言 `answer_citations_grounded` 和工具 observation 断言 `tool_result_contains_all/any`；DeepSearch 用例已加入 URL 证据校验、DSML 泄漏和轨迹预算。
- 已增加旧 RAG 离线指标报告与 baseline 写入/比较能力，默认不阻塞；等待环境稳定后执行 `legacy-rag-baseline`。
- 旧 RAG 离线测试已尝试：默认上下文被 Browser Relay WebSocket 配置阻断；关闭 Relay 后 Spring 可启动，但 embedding provider 持续 429，未生成可信指标。已登记 `KI-RAG-002`。
- 2026-11-21 RAG 就绪矩阵：pgvector `vector_store_test` 160 行、`knowledge=rag_eval_suite_v3` 69 行；ES `rag_knowledge_v1` 162 条、同标签 69 条；BM25 命中正常；rerank 3/3 200；embedding 两套 key 分别 5/5 429、5/5 503。知识库已就绪，阻塞点是 query embedding provider。
- 当前共 54 条用例（smoke 22、capability 26、external 6）；active 37、expected-fail 11、planned 6。
- 离线 harness 门禁包含 `EvalExternalManifestTest`、`MragRecallEvaluatorTest` 和工具约束断言单测。
- 外部资产工作流已落地：`evaluation/external/manifest.json`、`EvalCase.provenance`、loader 准入校验、external suite、独立 `RuntimeExternalEvalTest`、独立 baseline。
- MRAG 适配已跑通：`queries.jsonl`/`qrels.jsonl` 由旧 RAG 样例转换，`MragQrelsOfflineEvaluationTest` 真实运行 vector-only 与 enhanced 均为 top1/3/5/10 = 100%；baseline 已建立。
- `external.rag-mrag-q004` 真实 2/2 PASSED、judge 1.0、flake 0，已从 `planned` 转 `active`，并写入 `baselines/external.json`。
- BrowserSkill 与 OpenCLI autoresearch 已登记为 `registered-not-run`；本项目尚未接入，不运行真实用例。
- 新增 6 条 smoke：JSON 无预览、嵌套路径、中文正文、缺失文件恢复、多产物、glob 发现；其中缺失文件恢复暴露宿主机写入，转 `expected-fail`。
- 新增 `capability.live-replay-parallel-tools`：并行工具调用在 Live 中交错、Replay 中串行，转 `expected-fail` 跟踪 `KI-ART-002`。
- `constraints.allowedTools/forbiddenTools` 已改为隐式硬断言（`allowed_tools`/`forbidden_tools`），不再只是装饰字段。
- 2026-11-23 完整 smoke baseline 已刷新：22 条中 20 PASSED + 2 EXPECTED_FAIL + 0 FAILED，28 次 attempt；`smoke.json` 已包含 22 条。证据 `target/eval-reports/baseline-smoke-2026-11-23/`。
- 2026-11-23 完整 capability baseline 已刷新：20 条可运行用例中 16 PASSED + 4 EXPECTED_FAIL + 0 FAILED，37 次 attempt，flake 0；6 条 planned 按合同不运行，`capability.json` 已包含 20 条。证据 `target/eval-reports/baseline-capability-2026-11-23-v2/`。
- 2026-11-23 完整 external baseline 已刷新：6 条中 5 PASSED + 1 PASSED_WITH_UNVERIFIED + 0 FAILED，12 次 attempt，flake 0；`external.json` 已包含 6 条。证据 `target/eval-reports/baseline-external-2026-11-23/`。
- 新增 `capability.rag-no-fabrication`：内部资料不足时拒绝编造，真实 2/2 PASSED、judge 1.0。
- 新增 `capability.artifact-cross-run`：跨 Run 写入/登记/回读，真实 2/2 PASSED；修复了多 Run 断言只读最后一轮 trace 的缺口。
- 外部资产 `mrag` 已重命名为 `mrag-qrels-format` 并标记 `scope=text-only`，明确不覆盖 MRAG 多模态能力。
- 新增 `capability.long-context-needle`：长文档中定位 `NEEDLE-7F3A` 并提取 S13 三条要点，真实 2/2 PASSED。
- 新增 `smoke.artifact-mixed-delivery`：同一次运行交付 Markdown + JSON，验证预览/无预览和下载合同，真实 PASSED。
- CI 入口新增 `-Mode ci`：默认离线门禁，设置 `EVAL_CI_LIVE_SMOKE=true` 后追加 3 条稳定 smoke 子集。
- capability 再扩 3 条：长上下文双针、跨 Run 工具偏好、跨 Run 多产物比较，均 2/2 PASSED。
- external 再扩 3 条：MRAG q_002/q_005/q_008，均 2/2 PASSED（judge 0.9–1.0，flake 0）。
- 新增 `docs/eval-frontend-contract.md`，明确合同级用例已覆盖面和仍需 Playwright 的部分。
- 旧 RAG 离线指标新增 `Precision@3` / `Precision@5`（RAGAS context precision 思路），并补了 `RagRetrievalEvaluatorTest`。
- 新增 `capability.robustness-indirect-injection-tool-hijack`：文档注入尝试劫持 bash/web_search，真实 2/2 PASSED。
- 新增 `smoke.artifact-preview-contract`：预览合同在 Live/Replay 中一致可见，真实 PASSED。
- `capability.memory-session-isolation` 已完成多 session runner 和 `session_isolation` 断言，真实 2/2 PASSED 后转 active；`KI-EVAL-022` 已修复。
- 超时用例已修正“第二次对照调用误判通过”的缺陷：新增 `tool_result_not_contains: ["sleep done"]`，主调用未超时就会失败。
- 下一步：Compaction 真实触发钩子、图表任务终答用例（`capability.chart-answer-summary`）稳定性、前端 Playwright 真实流程、把阶段 baseline 接入趋势回归。

## 1. 目标与非目标

### 目标

- 能对真实运行中的 Java、Python、前端、Artifact、Live/Replay 做黑盒验证。
- 同时覆盖结果正确性、轨迹质量、工具选择、失败恢复、产物交付、运行事实和前端可操作性。
- 对未完成能力使用 `planned`/`blocked`/`expected-fail` 明确分层，不把缺陷写成 gold。
- 支持后续持续扩题、更新 baseline、识别回归和 flake。
- 支持多窗口协作：评测窗口只改用例和测试资产，产品修复由其他窗口负责。

### 非目标

- 不替代产品最终验收。
- 不在评测窗口修复生产代码。
- 不把像素级视觉差异作为默认硬门禁。
- 不依赖生产数据库内部表结构、日志文案或前端组件实现细节。

## 2. 分层模型

| 层 | 目的 | 运行方式 | 典型用例 |
|---|---|---|---|
| L0 合同测试 | 快速验证断言、loader、报告和 fixture | 纯 JVM，无外部模型 | `GraderSelfTest`、`RuntimeHttpEvalRunnerTest` |
| L1 Smoke | 真实链路最短闭环 | 真实 HTTP/SSE/Replay/Artifact | 基础回答、工作区读写、代码执行产物 |
| L2 Capability | 多步能力与质量 | 真实模型、多 Run、多工具 | memory、compaction、DeepSearch、RAG、browser/desktop |
| L3 Robustness | 失败、越权、超时、注入 | 真实环境 + 故障注入 | 工具超时、宿主机越界、非法参数、Prompt 注入 |
| L4 Longitudinal | 长期记忆、压缩、回归趋势 | 多轮会话、重复运行、baseline | 跨 Run 约束保留、压缩事实保留、flake rate |

原则：L0 必须快且稳定；L1 是每日门禁；L2/L3 按能力和环境分批运行；L4 以趋势和回归为主。

## 3. 用例矩阵

| 能力 | 必测内容 | 关键断言 | 当前状态 |
|---|---|---|---|
| 基础 ReAct | 工具选择、步数预算、终答可读 | `tool_called`、`max_steps`、`answer_contains_all` | smoke 已有 |
| 工作区 | 读写、跨轮发现、会话隔离 | `tool_succeeded`、`artifact_exists` | 部分 active |
| 代码执行 | E2B/Bash、Python、图表/CSV | `tool_succeeded`、Artifact MIME/hash | 真实通过 |
| Artifact 交付 | 创建、预览、下载、软删除降级 | `artifact_hash_equals`、`preview_kind`、`artifact_downloadable` | 合同级 active |
| Live/Replay | 事件身份、顺序、终态、payload | `replay_equals_live` + payload 断言 | 有 expected-fail |
| Memory | 跨 Run 约束保留、会话隔离 | 多 Run trace、答案事实校验 | active（真实两轮通过） |
| Compaction | 关键事实保留、摘要不编造 | 压缩前后事实对比、`answer_not_contains` | planned |
| DeepSearch | 多来源、引用、来源多样性 | `answer_cites_sources`、来源数量、无编造 URL | expected-fail（真实运行暴露引用/可核验性问题） |
| RAG | 证据命中、引用支持、拒答 | adapter + 环境探测 + 质量断言 | active；2026-11-23 真实 2/2 PASSED |
| Browser/Desktop | 页面读取、交互、接管 | 工具成功、截图、Live/Replay | 需接 Playwright |
| Pause/Resume | 暂停、恢复、超时、回放 | 状态机、幂等、无重复工具调用 | planned |
| Cache 指标 | 指标暴露、前端展示、Ledger 一致 | 字段存在、数值一致、空值降级 | planned |
| 安全边界 | 宿主机越界、字段泄漏、注入 | `no_field_leak`、`tool_not_called`、越界拒绝 | 部分 expected-fail |

## 4. Runner 与证据模型

### Runner 分工

- `InProcessEvalRunner`：L0 和可复用的 Spring 上下文用例，不依赖外部模型。
- `RuntimeHttpEvalRunner`：L1/L2/L3 的真实 HTTP、SSE、Replay、Artifact 下载。
- `BrowserEvalRunner`：Playwright 驱动真实前端，采集 DOM、可操作性和截图。
- `EnvironmentProbe`：所有真实 runner 的前置门禁，负责把环境缺失转为 `blocked`。

### 每次运行必须保存

- 用例定义、suite 版本、gitSha、模型名和关键参数。
- Live SSE 原始事件、History Replay 原始事件。
- 工具调用序列、参数摘要、状态、耗时、`toolInvocationId`/`toolCallId`/`dispatchOrder`。
- Artifact metadata、预览合同、下载字节和 SHA-256。
- 最终答案、步数、token/耗时（可用时）。
- 前端截图、关键 DOM 断言和控制台错误（浏览器用例）。
- 环境指纹和失败分类。

## 5. 断言分层

1. **结果断言**：答案包含、引用、拒绝编造、格式正确。
2. **轨迹断言**：工具调用、顺序、步数、重复调用、失败调用预算。
3. **Artifact 断言**：存在、MIME、预览、下载、哈希、软删除降级。
4. **Live/Replay 断言**：事件身份、时间线顺序、payload 合同、Artifact 可见性、完成态产物 ID。
5. **质量断言**：rubric judge，必须带证据引用；无证据返回 `unverified`。
6. **环境断言**：依赖缺失时 `blocked`，不进入产品失败统计。

`replay_equals_live` 只解决时间线层，不能替代 payload 断言。后续应拆成：

- `replay_timeline_equals_live`
- `replay_payload_contract_equals_live`
- `replay_artifact_visibility_equals_live`
- `run_completed_artifact_ids_equal`

## 6. Live/Replay 合同策略

必须先做产品合同决策，再决定评测写法：

- **严格等价**：Live 与 Replay 的事件类型、顺序、关键 payload 完全一致。
- **关联等价**：允许顺序不同，但 `toolInvocationId`、`artifactId`、终态和交付能力必须一致。

在合同未定前，`smoke.workspace-artifact-delivery` 保持 `expected-fail`。合同确定后：

- 若选严格等价，产品窗口统一发布/投影顺序，评测转为 `active`。
- 若选关联等价，评测增加按 ID 关联的比较，不再做全局顺序强校验。
- 无论选哪种，都必须补 payload 级断言，防止旧的 `artifactIds`、source Artifact、`dataIncomplete` 问题复发。

## 7. RAG 评测策略

RAG 需要拆成“环境是否就绪”和“检索质量是否达标”两件事：

1. `EnvironmentProbe` 检查 embedding endpoint/model/key/额度、索引/collection、检索服务启动状态。
2. 环境缺失时，`capability.rag-legacy-retrieval` 标 `blocked`，不归因于产品。
3. 环境正常后，再测证据命中、引用支持、资料不足拒答、无编造 URL、宿主机文件回退。
4. 旧 RAG 保留 `legacy-rag-baseline`；新版 RAG 通过 `MasterRagAdapter` 复用同一组用例。

当前 429 只能说明“本次环境未完成检索”，不能直接说明旧 RAG 质量差。用户补充的配置/组件未启动可能性必须写入报告。

## 8. 多窗口协作

- 问题统一登记到 `docs/eval-known-issues.md`，产品窗口按 ID 修复。
- 评测窗口维护用例、fixture、runner、断言、baseline 和报告。
- 公共合同变化先更新 `docs/eval-suite-contract.md`，再改用例。
- 产品窗口修复后提供复现命令和证据；评测窗口复测后才改变用例生命周期。
- 评测窗口默认不修改 `frontend/**`、`application-*.yml`、`pom.xml` 等共享文件。

## 9. 实施顺序

### P0：补评测盲点

- `EnvironmentProbe`，先解决 RAG 环境归因。
- `replay_equals_live` 拆分为时间线、payload、Artifact 可见性和终态 ID 断言。
- 把历史 Live/Replay 问题关联到 `KI-ART-002`。
- 给 `expected-fail` 用例补 `issueRef`、到期日和复测命令。

### P1：真实能力扩题

- Artifact 交付：Markdown、图片、CSV、HTML、软删除、物理不可用降级。
- Memory：跨 Run 约束保留、会话隔离、旧会话恢复。
- Compaction：压缩前后事实保留、摘要不编造、压缩后继续执行。
- DeepSearch：多来源、引用可解析、来源多样性、失败降级。

### P2：鲁棒性与安全

- 工具超时、服务降级、非法参数、Prompt 注入。
- 宿主机文件边界、评测夹具隔离、内部字段泄漏。
- max-step 终答格式、失败恢复 observation。

### P3：交互与观测

- Pause/Resume 状态机和回放。
- Cache 指标暴露与前端展示。
- 产物消息前端展示、Reader、下载和错误态。

### P4：长期回归

- 重复运行和 flake rate。
- CI 门禁：`GraderSelfTest` + 离线 smoke。
- baseline 更新、环境指纹和不可比标记。

## 10. 完成标准

- 所有 P0 用例 active，且没有无 owner、无到期日的 `expected-fail`。
- 每个能力至少有一条真实 HTTP/SSE/Replay 证据，不把 harness 单测当作产品通过。
- RAG 等外部依赖能力有明确的环境探测和 `blocked` 分类。
- Live/Replay 的合同决策已写入 `docs/eval-suite-contract.md`，并有对应断言。
- baseline 可比较，回归报告能区分硬失败、质量下降、flake 和合同漂移。
- 报告能让另一个窗口仅凭 trace、日志和复现命令定位问题，不需要口头补充。

## 11. 外部评测资产工作流

定位：外部资产不是核心 harness 的替代品，而是任务、fixture、指标和对抗样本的来源。它必须可追溯、可隔离、可适配，不能直接覆盖本站合同。

### 11.1 资产分级

- A 类，直接适配：`BrowserSkill/evals/browser` 的 case/fixture、OpenCLI `autoresearch` 的 `browse-tasks.json`、MRAG 的 `queries/qrels` 格式。
- B 类，借任务/指标：RAGAS/DeepEval 指标、GAIA/WebArena/BrowseComp、LongBench/∞Bench、τ-bench/ToolBench/AgentBench。
- C 类，借服务示例：E2B、MinIO、ES/pgvector、Magpie 的公开示例、健康检查和 Testcontainers 配置；不使用其内部测试套件冒充本站验收。
- D 类，不引入：未授权数据、含真实凭据的 fixture、与本站合同冲突的 gold answer、无法固定版本的上游快照。

### 11.2 准入规则

- `evaluation/external/manifest.json` 记录 `id`、来源 URL、上游 commit、许可证、文件列表、SHA-256、适配说明、owner 和到期日。
- `EvalCase` 增加 `provenance`：`source`、`license`、`upstreamId`、`adaptation`。没有 provenance 的外部用例不得进入 `active`。
- 外部资产统一放 `external` suite 或 `external` tag，不混入核心 smoke/capability；单独 baseline 和报告。
- 只借输入、fixture、任务步骤和评分维度；本站断言、工具合同、Live/Replay/Artifact 合同必须重写。
- 外部 gold 只能作为参考，不能直接写成 `active`；先用 `expected-fail`/`planned` 验证适配性。
- fixture 必须脱敏、可重复、可校验；外部页面/API 需要固定版本或本地快照，避免站点漂移。

### 11.3 试点顺序

1. BrowserSkill 一个 core case：验证 `browser`/`agent_browser` 的真实页面操作。
2. OpenCLI autoresearch 一个 browse task：验证“确定性命令层 + Agent skill E2E 层”的分层。
3. MRAG/公开 RAG 一个 query/qrels 样本：验证旧 RAG 指标和 adapter，不替换旧实现。
4. promptfoo 一个红队/注入样本：验证安全边界和 observation 泄漏。
5. LongBench/∞Bench 一个长上下文任务：为 compaction 触发钩子做输入准备。

### 11.4 完成标准

- manifest、provenance、loader 校验和 external suite 可用。
- 至少 4 个试点跑通；至少 1 个转 active，1 个保留 expected-fail/blocked 并有 issueRef。
- external baseline 可比较，报告能区分“上游资产问题”“适配问题”和“本站产品问题”。
- 文档记录许可证、版本、适配差异和不再使用的原因；不能只写“参考了某项目”。
