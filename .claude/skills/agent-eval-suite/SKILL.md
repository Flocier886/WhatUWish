---
name: agent-eval-suite
description: 为本项目新增、运行和维护 Agent 评测用例。适用于需要编写能力评测、冒烟评测、轨迹断言、Live/Replay 校验、Artifact 校验或回归 baseline 的任务；不适用于修改生产功能本身。
---

# Agent Evaluation Suite

## 使用边界

- 只修改测试域、评测资源、评测文档和本技能目录。
- 不修改生产代码、共享构建配置和前端实现；发现产品缺陷时登记到 `docs/eval-known-issues.md`，交给产品窗口修复。
- 不把当前错误行为写成 gold。未实现能力用 `planned`，已知缺陷用 `expected-fail`。
- 评测依赖的公共合同以 `docs/eval-suite-contract.md` 为准。

## 目录

- harness：`WhatUWish-app/src/test/java/com/flocier/test/eval/`
- 用例：`WhatUWish-app/src/test/resources/evaluation/suites/{smoke,capability,external,regression}/`
- fixture：`WhatUWish-app/src/test/resources/evaluation/fixtures/`
- 外部资产：`WhatUWish-app/src/test/resources/evaluation/external/manifest.json`
- meta-eval：`WhatUWish-app/src/test/resources/evaluation/meta/{known-good,known-bad}/`
- baseline：`WhatUWish-app/src/test/resources/evaluation/baselines/`
- 报告：`target/eval-reports/{timestamp}/`
- 旧 RAG：`WhatUWish-app/src/test/java/com/flocier/test/domain/rag/eval/`，标记为 `legacy-rag-baseline`
- MRAG 外部指标：`WhatUWish-app/src/test/java/com/flocier/test/domain/rag/eval/external/`

## 新增一条用例

1. 确定 `capability`、`priority`、`status` 和 `owner`。
2. 从现有 suite 复制最接近的 JSON，修改 `caseId`，保证全局唯一。
3. 准备最小 fixture；fixture 必须是脱敏、可重复、可版本化的文件。
4. 写 `input`：用户消息、附件、工作区种子。
   需要跨 Run 时写 `input.turns`，每轮复用同一 session，并用 `run_count_at_least` 断言实际轮数。
   需要跨 session 时写 `input.sessions[]`，每个 `sessionKey` 对应一个独立真实 session；`turns` 与 `sessions` 不能同时使用。
5. 写 `environment.requires`：明确依赖 MySQL、Redis、MinIO、Python 服务或外部账号。
6. 写 `constraints`：允许工具、禁止工具、最大步骤、最大工具调用、最大延迟。
7. 写 `assertions`：至少一条硬契约断言，且至少一条本项目专属不变量（Ledger、Replay、Artifact、observation 或权限）。
8. 需要质量评分时写 `rubric`，每个维度必须有可引用的证据要求。
9. 运行单条用例，确认能正常加载、执行和产出 trace。
10. 如果是已知缺陷，加 `issueRef` 和 `expiresAt`，状态设为 `expected-fail`。
11. `planned` 用例先通过 `-Deval.status=planned -Deval.runPlanned=true` 真跑；拿到证据后再改 `active`，不要直接改状态跳过验证。

### 外部资产用例

`suite=external` 或 `tags` 包含 `external` 的用例还必须：

1. 在 `evaluation/external/manifest.json` 登记资产：`id`、来源、许可证、commit、文件 SHA-256、适配说明、owner、复核日期。
2. 在 case 中提供 `provenance`：`source` 必须等于 manifest 的资产 `id`，并填写 `license`、`upstreamId`、`adaptation`。
3. 使用独立 suite、独立入口 `RuntimeExternalEvalTest` 和独立 baseline `baselines/external.json`。
4. 只借输入、fixture、任务步骤和评分维度；本站断言、工具合同、Live/Replay/Artifact 合同必须重写。
5. 先以 `planned`/`expected-fail` 验证适配性，至少真跑 2 次后再转 `active`。

没有 provenance、`source` 未登记或没有 owner 的外部用例会被 `EvalCaseLoader` 拒绝。
详细流程见 `docs/eval-external-assets.md`。

## 断言目录

硬契约：

- `tool_called` / `tool_not_called` / `tool_order`
- `tool_succeeded` / `tool_succeeded_any`
- `tool_result_contains_all` / `tool_result_contains_any`（`contains_all` 支持 `name` 或 `names`；`names` 表示候选工具任一命中即可）
- `tool_result_not_contains`（可省略 `name` 检查所有工具结果，用于确认 observation 未泄漏宿主机内容或注入标记）
- `max_steps` / `max_tool_calls` / `max_redundant_calls` / `max_failed_tool_calls` / `max_latency_ms`
- `run_count_at_least`
- `session_isolation`（source 会话必须可见秘密 marker，target 会话不得在终答、工具 observation、LLM/Artifact/终态事件中泄漏；并校验两个 key 不共享 sessionId）
- `artifact_exists` / `artifact_hash_equals` / `preview_kind`
- `preview_absent`（不可预览 MIME 的 Artifact 不应返回预览合同）
- `no_field_leak`
- `ledger_fact_complete`
- `replay_equals_live`
- `run_completed_artifact_ids_equal`
- `replay_artifact_visibility_equals_live`
- `replay_payload_contract_equals_live`
- `answer_contains_all`
- `answer_contains_any`
- `answer_not_contains`
- `answer_cites_sources`
- `answer_citations_grounded`
- `any_of`

`constraints.allowedTools` 和 `constraints.forbiddenTools` 会由断言引擎自动转成
`allowed_tools` / `forbidden_tools` 硬断言，支持 `workspace_*` 这类通配。不要把它们当装饰字段；
用例声明白名单时，模型调用白名单外工具会直接失败。

- `allowed_tools` 只统计**成功**的工具调用；失败尝试由 `max_failed_tool_calls` 负责。
- `forbidden_tools` 统计**所有尝试**，包括失败调用。
- `skill_view` / `skills_search` 是默认可用的基础设施工具，除非在 `forbidden_tools` 中显式禁止。

当前 smoke 为 22 条，其中 6 条因 `KI-SEC-001`（宿主机文件工具替代工作区工具）保持
`expected-fail`。新增 workspace 用例时不要因为模型偶发回退就放宽核心断言；保留 `expected-fail`
和 `issueRef`，等产品修复后再转 active。

多 Run 用例（`input.turns`）的断言会自动聚合 `trace.runs[]` 中的工具调用、Artifact、
Live/Replay 事件、步骤数和耗时；不要因为顶层 trace 只保留最后一轮就另写特判断言。

多 Session 用例（`input.sessions[]`）必须使用 `session_isolation`，不要把同 session 多轮
误当成会话隔离。marker 应是只存在于源会话的秘密值，不要把目标问题中本来就会出现的公开代号
当作泄漏标记；断言会排除 `RUN_STARTED.task`，避免用户输入造成假阳性。

长文档 needle 用例不要用 `workspace_read` 的 observation 断言 needle：observation 会被截断。
优先断言 `workspace_grep` 的命中结果，再用 `workspace_read` 验证成功执行。

`answer_cites_sources` 可用 `patterns` 扩展文件名、sourceId 等引用形态；默认只识别 `[n]` 和 HTTP URL。
`answer_citations_grounded` 要求答案中的 URL 出现在工具 observation 中，用于识别编造引用；observation 被截断时只覆盖可见窗口。
`tool_result_contains_all/any` 用于验证模型可见 observation 确实带回文件内容、搜索结果或错误原因；
需要接受多个等价工具路径时使用 `names`，不要为了单一路径放宽成只看终答。
需要接受同义表达时用 `answer_contains_any`；不要用单个固定词覆盖自然语言变体。
rubric judge 通过 `eval.judge.*` 显式开启，分数必须带 evidence，证据会写入结果和报告。

质量评分：

- `rubric_score_at_least`
- 维度分必须带理由和证据引用；无证据评分不采信。

## 生命周期

- `planned`：功能未实现或合同未稳定，默认跳过。
- `active`：正常评测，硬断言失败即失败。
- `expected-fail`：已知缺陷，跑但不阻塞 CI，必须带 `issueRef` 和 `expiresAt`。
- `blocked`：外部条件缺失，不计为通过。
- `retired`：过期或替代，不再运行。

## 运行

离线 harness 自测（不需要启动应用或模型）：

```powershell
mvn -pl WhatUWish-app -am -DskipTests=false "-Dtest=EvalSuiteSmokeTest,EvalCaseSelectorTest,EvalAssertionEngineTest,EvalFlakeAnalyzerTest,EvalBaselineWriterTest,EnvironmentProbeTest,HttpRubricJudgeTest,GraderSelfTest,RuntimeHttpEvalRunnerTest,EvalRegressionComparatorTest,EvalExternalManifestTest,MragRecallEvaluatorTest,RagRetrievalEvaluatorTest" "-Dsurefire.failIfNoSpecifiedTests=false" test
```

也可以直接用技能脚本：

```powershell
& .claude/skills/agent-eval-suite/scripts/run-eval.ps1 -Mode offline
& .claude/skills/agent-eval-suite/scripts/run-eval.ps1 -Mode smoke -Repeat 2
& .claude/skills/agent-eval-suite/scripts/run-eval.ps1 -Mode capability -Case capability.rag-legacy-retrieval -Repeat 2
& .claude/skills/agent-eval-suite/scripts/run-eval.ps1 -Mode external -Case external.rag-mrag-q004
& .claude/skills/agent-eval-suite/scripts/run-eval.ps1 -Mode rag -AssertRagBaseline -AssertMragBaseline
```

`capability` 模式在设置 `EVAL_JUDGE_API_KEY` 时自动开启 judge；可用
`EVAL_JUDGE_BASE_URL`、`EVAL_JUDGE_MODEL` 覆盖默认值。`rag` 模式默认关闭 Browser Relay，
同时运行旧 RAG 离线指标和 MRAG 外部指标；baseline 容差默认 0.05，可用
`EVAL_RAG_BASELINE_TOLERANCE`、`EVAL_MRAG_BASELINE_TOLERANCE` 覆盖。
rerank 服务不稳定时可用 `$env:EVAL_MRAG_STAGES='vector_only'` 只跑向量检索，
并在报告中注明缺少 enhanced 阶段。

真实 Runtime smoke（需要应用监听 `8091`，并具备 MySQL/MinIO/Python/模型）：

```powershell
mvn -pl WhatUWish-app -am -DskipTests=false "-Deval.runtime.live=true" "-Dtest=RuntimeSmokeEvalTest" "-Dsurefire.failIfNoSpecifiedTests=false" test
```

重复运行并输出 flake：

```powershell
mvn -pl WhatUWish-app -am -DskipTests=false "-Deval.runtime.live=true" "-Deval.repeat=3" "-Dtest=RuntimeSmokeEvalTest" "-Dsurefire.failIfNoSpecifiedTests=false" test
```

只验证 planned 用例：

```powershell
mvn -pl WhatUWish-app -am -DskipTests=false "-Deval.runtime.live=true" "-Deval.status=planned" "-Deval.runPlanned=true" "-Deval.case=smoke.upload-read-answer" "-Deval.output=target/eval-reports/planned-check" "-Dtest=RuntimeSmokeEvalTest" "-Dsurefire.failIfNoSpecifiedTests=false" test
```

`EvalRunnerMain` 支持 `--list`、`--suite`、`--capability`、`--priority`、`--status`、`--tags`、`--case`、`--include-planned`、`--run-planned`、`--repeat`、`--report-dir`、`--judge` 等参数；参数也可用 `--key=value`。

可用系统属性：

- `-Deval.baseUrl=http://localhost:8091`
- `-Deval.agentId=...`（不填则选择第一个 available agent）
- `-Deval.model=...`
- `-Deval.timeoutSeconds=600`
- `-Deval.suite=smoke` / `-Deval.capability=...` / `-Deval.priority=P0,P1` / `-Deval.status=active,expected-fail` / `-Deval.tags=smoke,replay` / `-Deval.case=...`
- `-Deval.repeat=3`（与 case 自身 `repeat` 取较大值）
- `-Deval.output=target/eval-reports/...`

报告输出在 `target/eval-reports/`，包含 `results.json`、`report.md`、逐 case 的 `traces/*.json`；重复运行时还有 `attempt-N/`、`flake.json` 和 `flake.md`。

运行前先做环境预检；缺失服务时用例标记 `blocked`，不得用 mock 冒充真实链路。

`EnvironmentProbe` 会检查 runtime agents、Python 健康端点、MinIO、RAG/ES、MySQL、Redis、pgvector、`browser-relay` 和 `agent-browser`；可用 `eval.*` 系统属性覆盖地址和超时。需要检查 embedding 配额时，显式设置 `eval.embedding.probeEnabled=true` 及 `eval.embedding.baseUrl/apiKey/model`。探测结果会写入 `results.json.environmentChecks` 和报告 `## Environment`。

## 判定与报告

- 硬断言失败：`product-defect` 或 `contract-drift`，必须附 trace。
- 质量分不达标：单独记录，不覆盖硬断言结果。
- 重复运行不一致：`flake.json`/`flake.md` 记录；active 用例混合 PASS/FAIL/BLOCKED 视为 flake，测试入口失败。
- 环境缺失：`environment-missing`，标记 `blocked`。
- 用例自身错误：`case-defect`，先修用例。

## Baseline

- 只在环境指纹、模型和 suite 版本一致时更新 baseline。
- 指纹变化时 `EvalBaselineWriter` 默认拒绝覆盖；确认迁移后显式设置 `-Deval.baseline.allowFingerprintChange=true`。
- active 用例从通过变失败是回归；质量分下降超过阈值是告警。
- 更新 baseline 必须在报告中写明原因和变更范围。

## Meta-eval

任何断言引擎或 judge 改动，先运行 `GraderSelfTest`：

- 已知好轨迹必须通过。
- 已知坏轨迹必须失败：删除 Artifact、泄漏字段、打乱 Replay、重复调用、答案无引用。
- 不能让任何坏轨迹失败的断言视为无效。

## 禁止事项

- 禁止用日志文本作为断言依据。
- 禁止直接读取生产内部字段或数据库表结构来绕过公共合同。
- 禁止把 `expected-fail` 当作通过。
- 禁止在没有人工审核的情况下把 AI 生成的 gold 直接设为 `active`。
- 禁止为了单题通过而修改生产 Prompt 或工具实现。
