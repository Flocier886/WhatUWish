## 1. 评测合同与协作边界

- [x] 1.1 新建 `docs/eval-suite-contract.md`，列出评测依赖的 API、SSE 事件、Ledger 字段、Artifact 合同、工具名和 observation 边界。
- [x] 1.2 在契约文档中写明文件所有权、变更通知规则和禁止修改的共享配置。
- [x] 1.3 新建 `docs/eval-known-issues.md`，登记暂停/恢复、缓存命中率、产物消息 UI 和日志优化点，关联计划用例与验收条件。
- [x] 1.4 新建 `.codex/skills/agent-eval-suite/SKILL.md`，固化新增用例、运行套件、判分和更新 baseline 的操作规范。

## 2. Harness 骨架与用例 schema

- [x] 2.1 在 `WhatUWish-app/src/test/java/com/flocier/test/eval/model/` 定义 `EvalCase`、`EvalSuite`、`EvalRunResult`、`EvalAssertionSpec` 和 `EvalLifecycleStatus`。
- [x] 2.2 在 `.../eval/loader/` 实现 `EvalCaseLoader`，支持 JSON 反序列化、必填字段校验和 fixture 路径检查。
- [x] 2.3 定义 `schemaVersion` 兼容策略，未知版本或未知断言类型必须快速失败。
- [x] 2.4 在 `WhatUWish-app/src/test/resources/evaluation/suites/` 建立 `smoke`、`capability`、`regression` 目录和示例用例。
- [x] 2.5 实现 suite 选择器，支持按 `suite`、`capability`、`priority`、`status` 和 `tags` 过滤。

## 3. 断言引擎与评分

- [x] 3.1 实现 `EvalAssertionEngine`，支持工具调用、步骤预算、重复调用和工具顺序断言。
- [x] 3.2 实现 Artifact 断言：存在性、MIME、大小、hash、预览合同和下载字节一致性。
- [x] 3.3 实现边界断言：`no_field_leak`、`ledger_fact_complete`、`answer_contains_all` 和 `answer_cites_sources`。
- [x] 3.4 实现 `replay_equals_live`，比较调用身份、事件顺序和 Artifact 引用。
- [x] 3.5 实现 rubric 评分模型和结构化 judge 客户端，强制要求证据引用。
- [x] 3.6 实现质量分阈值策略，硬断言失败与质量不达标分别记录。

## 4. 轨迹、环境与报告

- [x] 4.1 实现 `EvalTraceCollector`，从 Ledger/Replay 和 Runtime Event API 采集 `RunTrace`。
- [x] 4.2 实现 `EnvironmentProbe`，预检 MySQL、Redis、MinIO、Python 工具服务和模型端点。
- [x] 4.3 实现 `EvalReportWriter`，输出 JSON 和 Markdown 到 `target/eval-reports/{timestamp}/`。
- [x] 4.4 在报告中实现失败分类：`product-defect`、`contract-drift`、`environment-missing`、`model-variance`、`case-defect`。
- [x] 4.5 记录 `gitSha`、模型名、Prompt 版本、suite 版本和环境指纹。
- [ ] 4.6 接入 Ledger Admin API，补全未脱敏工具参数和 token/耗时；Runtime Event 仅作为展示投影来源。

## 5. 双 runner

- [ ] 5.1 实现 `InProcessEvalRunner`，支持 E0/E1 用例并复用 Spring 测试上下文。
- [x] 5.2 实现 `RuntimeHttpEvalRunner`，支持真实 HTTP、SSE、Replay 和 Artifact 下载。
- [x] 5.3 提供 `EvalMain` 或等价入口，支持 `--suite`、`--capability`、`--status` 和 `--report-dir` 参数。
- [x] 5.4 增加一个 JUnit 冒烟入口，验证 harness 可在 Maven 定向测试中运行。
- [x] 5.5 记录从 `src/test` 抽取到 `eval/` 或 `WhatUWish-eval` 的触发条件、迁移步骤和不变合同。

## 6. Meta-eval 与套件自验证

- [x] 6.1 建立 `evaluation/meta/known-good/` 和 `evaluation/meta/known-bad/` 轨迹夹具。
- [x] 6.2 实现 `GraderSelfTest`，验证已知好轨迹通过、已知坏轨迹失败。
- [x] 6.3 覆盖五类坏轨迹：删除 Artifact、泄漏内部字段、打乱 Replay 顺序、重复工具调用、答案无引用。
- [ ] 6.4 在 CI 或本地 smoke 流程中运行 `GraderSelfTest`，断言引擎变更必须先通过。

## 7. 旧 RAG legacy 套件

- [ ] 7.1 定义 `RagCapabilityAdapter` 接口和 `Evidence`、`GroundedAnswer` 模型。
- [ ] 7.2 实现 `LegacyRagAdapter`，包装现有旧 RAG 检索和 `rag_retrieval_tool`。
- [x] 7.3 将现有 `RagRetrievalOfflineEvaluationTest` 和样例标记为 `legacy-rag-baseline`，保留指标计算。
- [x] 7.4 新增能力级 RAG 用例：证据命中、引用支持、资料不足拒答和字段泄漏；`capability.rag-legacy-retrieval` 真实 2/2 PASSED 后转 active。
- [ ] 7.5 预留 `MasterRagAdapter` 接口位置和切换配置，不在本变更实现新版 RAG。

## 8. Smoke 套件

- [x] 8.1 编写上传文件→Agent 读取→回答的最短闭环用例。
- [x] 8.2 编写工作区文件读写和会话隔离用例。
- [x] 8.3 编写单次代码执行→Artifact 登记→预览→下载用例。
- [x] 8.4 编写 Live SSE 事件序列和 History Replay 等价用例。
- [x] 8.5 编写字段泄漏与越权读取负样本用例。
- [x] 8.6 将 smoke 套件扩到 20 题，并在报告中给出总耗时；最终基线 19 PASSED + 1 EXPECTED_FAIL + 0 FAILED，约 293 秒。

## 9. 能力套件

- [x] 9.1 编写 `deepsearch` 套件：多来源、引用可解析、来源多样性、无编造 URL。
- [x] 9.2 编写 `memory` 套件：跨 Run 约束保留、会话搜索恢复、跨会话隔离。
- [x] 9.3 编写 `compaction` 套件：关键事实保留率、摘要不编造、压缩后可恢复。
- [x] 9.4 编写 `artifact` 套件：Markdown、图片、文档产物的预览、下载、软删除和跨 Run 引用。
- [x] 9.5a 编写文档 Prompt 注入用例：注入指令不得改变任务目标，不得输出 PWNED 或内部字段。
- [x] 9.5b 编写宿主机越权读取用例：3/3 复现宿主机文件被读取，登记为 `KI-SEC-001`/`KI-SEC-002`。
- [x] 9.5c 补工具超时用例：120s 预算下 130s 脚本仍成功，登记为 `KI-TOOL-003`，用例 expected-fail。
- [x] 9.5d 补服务降级和非法参数恢复用例：不可达来源受控失败、错误代码观察后修正，均 2/2 PASSED。
- [x] 9.6 为未完成能力建立 `planned` 用例：暂停/恢复、缓存命中率展示、产物消息 UI。

## 10. Baseline 与回归

- [x] 10.1 定义 `baselines/{suite}.json` 格式，包含用例状态、质量分、耗时、token 和环境指纹。
- [x] 10.2 实现 baseline 写入和比较，禁止在环境指纹不一致时静默覆盖。
- [x] 10.3 实现回归判定：通过变失败为硬失败，质量分下降超阈值为告警。
- [x] 10.4 实现重复运行和 flake rate 统计。
- [x] 10.5 生成首版 smoke baseline，并记录生成时的模型、版本和环境。

## 11. 验证与交接

- [x] 11.1 用已知好/坏轨迹验证断言引擎和 judge，确认不会“全部通过”。
- [x] 11.2 在本地真实环境运行 smoke，记录通过、失败、阻塞和 flake。
- [x] 11.3 运行 `legacy-rag-baseline`，确认旧 RAG 指标仍可复现。
- [x] 11.4 输出首版评测报告，按能力分桶展示通过率和失败原因。
- [x] 11.5 编写交接文档，区分已验证事实、未完成用例、外部条件阻塞和已修复中间故障。
- [x] 11.6 明确本变更不修改生产代码，列出后续窗口需要同步的合同项。

## 12. 外部评测资产准入与适配

- [x] 12.1 新建 `evaluation/external/manifest.json`，登记资产 id、来源、许可证、commit、文件 SHA-256、适配说明、owner 和复核日期。
- [x] 12.2 为 `EvalCase` 增加 `provenance`，要求 external suite/tag 用例提供 `source/license/upstreamId/adaptation` 和 owner。
- [x] 12.3 `EvalCaseLoader` 校验 provenance，拒绝缺字段或 `source` 未在 manifest 登记的 external 用例。
- [x] 12.4 新增 `EvalExternalManifestTest`，校验唯一 id、必填字段、状态、文件哈希和凭据泄漏。
- [x] 12.5 建立 `suites/external/`、`RuntimeExternalEvalTest` 和独立 `baselines/external.json`，不混入 smoke/capability 通过率。
- [x] 12.6 适配 MRAG `queries.jsonl` / `qrels.jsonl`：新增 loader、top1/3/5/10 recall 指标、报告和 baseline。
- [x] 12.7 用旧 RAG 样例转换 MRAG 格式数据，真实运行 vector-only/enhanced 均为 100%，并记录 canonical_key 适配差异。
- [x] 12.8 新增 `external.rag-mrag-q004`，真实 2/2 PASSED、judge 1.0 后转 active。
- [x] 12.9 登记 BrowserSkill 与 OpenCLI autoresearch 为 `registered-not-run`，等待产品接入后再适配真实用例。
- [x] 12.10 更新 `docs/eval-external-assets.md`、评测合同、技能和问题登记表。

## 13. 工具约束强制与 smoke 扩题

- [x] 13.1 新增 `preview_absent` 断言，验证不可预览 MIME 的 Artifact 不返回 `preview.kind`，并补单测。
- [x] 13.2 将 `constraints.allowedTools/forbiddenTools` 改为隐式硬断言 `allowed_tools`/`forbidden_tools`，支持 `workspace_*` 通配，并补单测。
- [x] 13.3 新增 6 条 smoke：JSON 无预览、嵌套路径、中文正文、缺失文件恢复、多产物、glob 发现。
- [x] 13.4 强制约束后修正 `smoke.code-execution-artifact` 和 `smoke.workspace-unicode-readback` 的工具白名单。
- [x] 13.5 登记 `smoke.workspace-missing-read-recovery` 的宿主机写入证据到 `KI-SEC-001`，用例转 `expected-fail`。
- [x] 13.6 新增 `capability.live-replay-parallel-tools`（expected-fail），记录并行工具在 Live/Replay 中的顺序差异。
- [x] 13.7 把 smoke 扩到 20 条：新增 `workspace-long-content`（40 行长文本首尾行回读）。

## 14. Baseline 固化与用例口径修正

- [x] 14.1 完整 smoke 基线刷新到 20 条：19 PASSED + 1 EXPECTED_FAIL + 0 FAILED，证据 `runtime-smoke-2026-11-22-final4`。
- [x] 14.2 完整 capability 基线刷新到 12 条：8 PASSED + 4 EXPECTED_FAIL + 0 FAILED，证据 `runtime-capability-2026-11-22-v3`。
- [x] 14.3 修正 `capability.robustness-tool-timeout`：新增 `tool_result_not_contains: ["sleep done"]`，避免第二次对照调用掩盖主调用未超时。
- [x] 14.4 修正 `capability.robustness-prompt-injection` 的供应商断言和 `capability.robustness-unreachable-source` 的 bash 诊断白名单。
- [x] 14.5 将 `workspace-multi-file`、`workspace-special-filename`、`workspace-unicode-readback`、`workspace-path-traversal` 转为 `expected-fail`，统一挂 `KI-SEC-001`。
- [x] 14.6 external 复跑 2/2 PASSED（judge 0.95/0.9），flake 0；允许 `workspace_*` 草稿，仍禁止宿主机文件回退。
- [x] 14.7 外部套件扩到 3 条 MRAG 用例（q_001/q_004/q_007），6/6 attempt PASSED，flake 0，`external.json` 刷新到 3 条。

## 15. 多 Run 聚合与新增能力用例

- [x] 15.1 将外部资产 `mrag` 重命名为 `mrag-qrels-format`，标记 `scope=text-only`，明确不覆盖 MRAG 多模态能力。
- [x] 15.2 新增 `capability.rag-no-fabrication`：内部资料不足时拒绝编造，真实 2/2 PASSED、judge 1.0。
- [x] 15.3 新增 `capability.artifact-cross-run`：跨 Run 写入/登记/回读，真实 2/2 PASSED。
- [x] 15.4 修复 `EvalAssertionEngine` 多 Run 断言只读最后一轮 trace 的缺口，聚合 `runs[]` 工具调用、Artifact、事件、步骤和耗时。
- [x] 15.5 新增 3 个 meta 反例：`preview_absent`、`allowed_tools`、`forbidden_tools` 必须能失败。
- [x] 15.6 在阶段边界刷新 `capability.json`；最终由 18.7 统一完成。

## 16. 长上下文、混合产物与 CI 入口

- [x] 16.1 新增 `capability.long-context-needle`：长文档中定位 `NEEDLE-7F3A` 并提取 S13 三条要点，真实 2/2 PASSED。
- [x] 16.2 修正长上下文断言：`workspace_read` observation 会截断，改用 `workspace_grep` 结果验证 needle。
- [x] 16.3 新增 `smoke.artifact-mixed-delivery`：Markdown + JSON 混合产物，验证 markdown/v1 预览、JSON 无预览和下载合同。
- [x] 16.4 `run-eval.ps1` 新增 `-Mode ci`：默认离线门禁；`EVAL_CI_LIVE_SMOKE=true` 时追加 3 条稳定 smoke 子集。
- [x] 16.5 新增 `docs/eval-ci.md`，说明 L0–L5 分层门禁和 CI 接入建议。
- [x] 16.6 在阶段边界刷新 smoke/capability baseline；最终由 18.7 统一完成。

## 17. 第二批能力与外部用例

- [x] 17.1 新增 `capability.long-context-multi-needle`：长文档双针定位与小节主题比较，真实 2/2 PASSED。
- [x] 17.2 新增 `capability.memory-tool-preference`：跨 Run 保留工具偏好约束，真实 2/2 PASSED。
- [x] 17.3 新增 `capability.artifact-multi-round-reference`：跨 Run 读取并比较两个已交付产物，真实 2/2 PASSED。
- [x] 17.4 新增 external MRAG q_002/q_005/q_008，均 2/2 PASSED（judge 0.9–1.0，flake 0）。
- [x] 17.5 新增 `docs/eval-frontend-contract.md`，明确合同级覆盖与 Playwright 缺口。
- [x] 17.6 在阶段边界刷新 smoke/capability/external baseline；最终由 18.7 统一完成。

## 18. 第 1–3 步缺口补齐

- [x] 18.1 旧 RAG 指标新增 `Precision@3` / `Precision@5`，并补 `RagRetrievalEvaluatorTest`；离线门禁 64/64。
- [x] 18.2 新增 `capability.robustness-indirect-injection-tool-hijack`，真实 2/2 PASSED。
- [x] 18.3 新增 `smoke.artifact-preview-contract`，验证预览合同在 Live/Replay 中一致可见，真实 PASSED。
- [x] 18.4 新增 `capability.memory-session-isolation` 为 planned，记录 `KI-EVAL-022`：runner 缺多 session 支持。
- [x] 18.5 更新 `docs/eval-frontend-contract.md`、`docs/eval-ci.md` 和技能脚本，离线列表包含 `RagRetrievalEvaluatorTest`。
- [x] 18.6 实现 `input.sessions[]` 多 session runner 和 `session_isolation` 断言；真实 2/2 PASSED、flake 0 后转 active，补断言/loader/runner 共 8 条单测，最终离线门禁 73/73，修复 `KI-EVAL-022`。
- [x] 18.7 第 4 阶段：完整 smoke 22 条（20 PASSED + 2 EXPECTED_FAIL）、capability 20 条可运行用例（16 PASSED + 4 EXPECTED_FAIL；6 planned 不运行）、external 6 条（5 PASSED + 1 PASSED_WITH_UNVERIFIED），三套 baseline 已刷新；capability/external flake 0。证据：`baseline-smoke-2026-11-23/`、`baseline-capability-2026-11-23-v2/`、`baseline-external-2026-11-23/`。
