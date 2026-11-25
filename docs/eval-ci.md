# 评测 CI 门禁

> 日期：2026-11-22。定位：说明如何把 Agent 评测接入 CI，以及哪些套件适合每次提交、哪些只适合阶段边界或发布前。

## 1. 分层门禁

| 层 | 运行时机 | 内容 | 是否阻塞 |
|---|---|---|---|
| L0 离线 | 每次提交 | `EvalSuiteSmokeTest`、`EvalAssertionEngineTest`、`GraderSelfTest`、`EvalExternalManifestTest`、`MragRecallEvaluatorTest` 等 | 是 |
| L1 真实 smoke 子集 | 每次合并或夜间 | 基础回答、工作区读写、Markdown 产物下载 | 是 |
| L2 完整 smoke | 阶段边界 | 22 条 smoke | 是，expected-fail 不计通过 |
| L3 完整 capability | 阶段边界 | active + expected-fail capability | 是，expected-fail 不计通过 |
| L4 external | 阶段边界 | MRAG 格式文本 RAG | 是，flake 超阈值阻断 |
| L5 发布前 | 发布候选 | smoke + capability + external + RAG 离线 + 前端 E2E | 是 |

## 2. 本地 CI 命令

仅离线门禁：

```powershell
& .codex/skills/agent-eval-suite/scripts/run-eval.ps1 -Mode ci
```

离线 + 真实 smoke 子集（需要 Java 应用监听 `8091`）：

```powershell
$env:EVAL_CI_LIVE_SMOKE = 'true'
& .codex/skills/agent-eval-suite/scripts/run-eval.ps1 -Mode ci
```

报告位置：

- 离线：`target/eval-reports/ci/`
- 真实子集：`target/eval-reports/ci-live/`

## 3. CI 接入建议

1. 每次提交只跑 `-Mode ci`，保证断言引擎、loader、manifest 和报告不被破坏。
2. 合并请求或夜间任务设置 `EVAL_CI_LIVE_SMOKE=true`，跑 3 条稳定 smoke。
3. 完整 smoke/capability/external 只在阶段边界或发布前跑，避免每次提交消耗 15–30 分钟模型调用。
4. CI 环境缺失 MySQL/MinIO/模型时，live 子集标记 `blocked`，不得计为通过。
5. flake 超阈值时阻断；`expected-fail` 不计入通过率。

## 4. 不做什么

- 不在每次提交跑完整 capability；DeepSearch 和 RAG judge 会显著拉长反馈时间。
- 不用 mock 冒充真实 HTTP/SSE/Replay/Artifact。
- 不把 `expected-fail`、`blocked`、`skipped` 或零测试收集当作通过。
- 不在 CI 中写入或覆盖 baseline；baseline 只在阶段边界、环境指纹一致时刷新。
