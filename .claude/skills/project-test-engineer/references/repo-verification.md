# Repo Verification Reference

## Command Matrix

Backend:

```powershell
mvn -pl WhatUWish-app -am test-compile -DskipTests -q
mvn -pl WhatUWish-app -am -DskipTests=false "-Dtest=YourTest" "-Dsurefire.failIfNoSpecifiedTests=false" test
```

Frontend:

```powershell
cd frontend
npm test -- --run
npm test -- --run src/path/to/YourTest.test.tsx
npm run lint
npm run build
npm run test:e2e
npx playwright test e2e/runtime-workbench.spec.ts --project=desktop
```

Agent Eval:

```powershell
& .claude/skills/agent-eval-suite/scripts/run-eval.ps1 -Mode offline
& .claude/skills/agent-eval-suite/scripts/run-eval.ps1 -Mode smoke -Repeat 2
& .claude/skills/agent-eval-suite/scripts/run-eval.ps1 -Mode capability -Repeat 2
& .claude/skills/agent-eval-suite/scripts/run-eval.ps1 -Mode rag -AssertRagBaseline
```

`capability` 模式在设置 `EVAL_JUDGE_API_KEY` 时自动开启 judge；可用 `EVAL_JUDGE_BASE_URL`、`EVAL_JUDGE_MODEL` 覆盖。`rag` 模式默认关闭 Browser Relay，旧 RAG baseline 容差默认 0.05。

## Environment Probe

真实运行前至少确认：

| 依赖 | 检查 | 缺失处理 |
|---|---|---|
| Java Backend | `http://127.0.0.1:8091/actuator/health` 为 `UP` | `BLOCKED` |
| Python Tool Service | `http://127.0.0.1:18081/api/v1/health` 为 200 | `BLOCKED` |
| MySQL | `127.0.0.1:3306` 可连接且迁移完成 | `BLOCKED` |
| Redis | 配置地址可连接 | `BLOCKED` |
| MinIO | health endpoint 为 200 | `BLOCKED` |
| PgVector / Elasticsearch | 端口可达；RAG 用例需要 embedding provider | `BLOCKED` |
| RabbitMQ | 配置地址可连接 | `BLOCKED` |
| Model / Judge | endpoint、模型名、额度可用 | `BLOCKED` |
| Vite / Playwright | `127.0.0.1:5173` 可访问；浏览器可启动 | `BLOCKED` |
| E2B / code execution | 外部沙箱可用 | `BLOCKED` |

环境缺失时不要用 mock 冒充真实链路；记录探测命令、缺失项和错误，不把环境问题归因于产品。

## Baseline Health

开工前先跑一条最快、不依赖外部模型的 fixture E2E（或最小测试），记录基线结果：

- 失败先分类 `test-defect` / `environment-missing`，写明 owner（如认证门导致旧 fixture 失效时归 E2E 骨架任务），不得归因本次功能。
- 旧 fixture 与当前认证/路由不一致时，不把它们当回归 PASS；在计划中显式写 `FAIL` 或 `BLOCKED`。
- 没有基线就跑，容易把旧红当新红、把旧绿当新绿；基线结论必须写进验证计划。

## Agent Eval Specifics

- 用例目录：`WhatUWish-app/src/test/resources/evaluation/suites/{smoke,capability,regression}/`
- harness：`WhatUWish-app/src/test/java/com/flocier/test/eval/`
- 合同：`docs/eval-suite-contract.md`
- 问题登记：`docs/eval-known-issues.md`
- 报告：`WhatUWish-app/target/eval-reports/`
- 旧 RAG：`RagRetrievalOfflineEvaluationTest`，baseline 在 `evaluation/baselines/rag-legacy-{scenario}.json`

生命周期：`planned` 默认跳过；`active` 硬断言失败即失败；`expected-fail` 必须带 `issueRef` 和 `expiresAt`；`blocked` 不计通过；`retired` 不再运行。

新增断言前先确认 `EvalAssertionTypes` 已注册，并补 `EvalAssertionEngineTest`。涉及 observation 泄漏时优先用 `tool_result_not_contains`；涉及引用时用 `answer_cites_sources` / `answer_citations_grounded`；涉及 Artifact 时同时检查存在性、MIME、预览合同和下载能力。

单次成功不能证明稳定。需要重复运行时用 `-Deval.repeat` 或 case 的 `repeat`，检查 `flake.md`；`active` 用例混合 PASS/FAIL/BLOCKED 视为 flake。

## Failure Report Template

```text
结论：PASS / FAIL / BLOCKED / NOT_RUN / INCONCLUSIVE / EXPECTED_FAIL

验证范围：
- 目标：
- 纳入层：
- 排除范围：

执行证据：
- 命令：
- 工作目录：
- 退出码：
- 测试数量：通过 / 失败 / 跳过
- 证据路径：

事实：
- ...

失败归因：
- 分类：
- 复现命令：
- 期望 vs 实际：
- 最小证据：

未覆盖与阻塞：
- ...

剩余风险：
- ...

建议下一步：
- 最小修复动作：
- 处理窗口：
- 复测命令：
```

## SSE Contract Smoke

- `POST /api/v1/runtime-events/run` 与 `.../user-inputs/resume` 返回 `text/event-stream`；请求必须显式携带 `Accept: text/event-stream`。不要用浏览器/HTTP 客户端默认的 `Accept: application/json`。
- 错误内容协商可能表现为 `500 INTERNAL`，不是产品失败。先改回正确 `Accept` 重试；只有重试后仍失败，才按产品缺陷登记。
- 证据里记录请求头（可脱敏）、状态码、`Content-Type`、`X-Run-Id`/`X-Request-Id` 和事件序列；不要把首次错误请求留下的 500 文件直接当作产品证据。
- EventSource 客户端通常自动带正确 `Accept`；用 `requests/curl` 写测试时这是高频测试缺陷，先归类 `test-defect`。

## Multi-Window and Secrets

- 修改前先看 `git status`，不要覆盖其他窗口的未提交改动。
- `application-dev.yml`、`application-prod.yml` 可能含私密配置且被 Git 忽略；不要把真实 key、token、密码写入测试、fixture 或报告。Java 私密配置写在 `src/main/resources` 的 `application-<profile>.yml`。
- 共享数据库、对象存储和评测 baseline 属于协作资源；写操作前确认目标、备份和回滚路径。
