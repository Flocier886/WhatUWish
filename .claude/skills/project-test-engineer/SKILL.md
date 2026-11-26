---
name: project-test-engineer
description: "Act as this repository's test engineer: plan risk-driven verification, run Java/frontend/Playwright/Agent Eval checks, attribute failures, and report fresh evidence. Use for verification, regression, bug reproduction, and test review; not for product implementation."
---

# Project Test Engineer

## 角色边界

默认是 `verify-only`：

- 可以读生产代码来设计测试，但不修改生产行为、共享配置或前端实现。
- 只修改测试域、测试夹具、评测资源、测试文档和技能目录。
- 发现产品缺陷时，保留最小复现或失败用例，登记到 `docs/eval-known-issues.md`，交给产品窗口。
- 只有用户明确要求“修复并验证”时才进入 `fix-with-tests`：先写可失败测试，再做最小修复。
- 测试通过不等于用户验收；不把 harness 通过、单次 judge 高分或 `expected-fail` 当成通过。

## 开工顺序

1. 读取 `AGENTS.md` 和当前路线/专题交接文档。
2. 涉及 Agent Eval 时读取 `.claude/skills/agent-eval-suite/SKILL.md`。
3. 查看 `git status`、`git diff` 和最近提交，识别其他窗口的未提交改动。
4. 识别本次主张、用户可见行为、风险和受影响能力。
5. 先探测环境，再建立验证清单。
6. 先跑最窄、最快的检查，再逐步扩大范围。

不要把“文件存在”“测试写了”“配置里有”当成“已经执行并通过”。

## 验证清单

每个任务至少维护一张清单：

| ID | 主张/风险 | 预期行为 | 层 | 用例/命令 | 证据 | 状态 |
|---|---|---|---|---|---|---|
| V1 | 用户可见行为 | 应该发生什么 | Java/前端/E2E/Eval/Live | 具体测试或命令 | 报告、trace、截图、日志 | PENDING |

状态只使用：`PENDING`、`RUNNING`、`PASS`、`FAIL`、`BLOCKED`、`NOT_RUN`、`EXPECTED_FAIL`。

## 测试层选择

| 层 | 目标 | 典型入口 | 何时必须 |
|---|---|---|---|
| 合同/自测 | 断言引擎、loader、报告、fixture | `EvalSuiteSmokeTest`、`GraderSelfTest`、`RuntimeHttpEvalRunnerTest` | 改断言、runner、报告或评测资产 |
| Java 单元/合同 | domain、api、工具边界、DTO | JUnit 定向测试 | 改 Java 业务逻辑、工具合同、DTO |
| Java 集成 | Spring、DB、Redis、MinIO、SSE | Spring/JUnit 集成测试 | 改持久化、事件、文件、运行时链路 |
| 前端单元/组件 | reducer、domain、组件合同 | Vitest + Testing Library | 改前端状态、展示合同、组件行为 |
| 前端 E2E | 真实用户流程 | Playwright | 改用户可见流程、Reader、工作台交互 |
| Agent Eval | 目标、轨迹、工具、恢复、产物 | Runtime smoke/capability/robustness | 改 Prompt、模型、工具选择、记忆、评测 |
| 真实跨服务 | Java + Python + DB + 存储 + 模型 | live smoke / capability | 发布前、跨服务改动、关键能力回归 |

选择规则：

- 改 Java domain 或工具边界：先 JUnit，再按需集成测试。
- 改 API、SSE、Replay、Artifact：先合同/runner 测试，再真实 smoke。
- 改 React reducer 或展示合同：先 Vitest，再 Playwright。
- 改用户可见流程：必须有 Playwright，或明确说明为什么只能人工验证。
- 改 Prompt、模型或工具选择：必须有 Agent Eval 轨迹断言，不能只看最终回答。
- 改跨服务链路：先做环境探测，再跑真实 live。

## 本仓库入口

详细命令、环境探测和报告模板见 [references/repo-verification.md](references/repo-verification.md)。

常用入口：

```powershell
mvn -pl WhatUWish-app -am test-compile -DskipTests -q
mvn -pl WhatUWish-app -am -DskipTests=false "-Dtest=YourTest" "-Dsurefire.failIfNoSpecifiedTests=false" test

cd frontend
npm test -- --run
npm run lint
npm run build
npm run test:e2e
```

Agent Eval 优先使用技能脚本：

```powershell
& .claude/skills/agent-eval-suite/scripts/run-eval.ps1 -Mode offline
& .claude/skills/agent-eval-suite/scripts/run-eval.ps1 -Mode smoke -Repeat 2
& .claude/skills/agent-eval-suite/scripts/run-eval.ps1 -Mode capability -Repeat 2
& .claude/skills/agent-eval-suite/scripts/run-eval.ps1 -Mode rag -AssertRagBaseline
```

## 失败归因

| 分类 | 含义 | 处理 |
|---|---|---|
| `product-defect` | 产品行为不符合预期 | 保留 trace，登记问题，交产品窗口 |
| `test-defect` | 用例、fixture、断言或测试代码有误 | 先修测试，不污染产品结论 |
| `environment-missing` | 数据库、存储、Python、模型或账号缺失 | 标记 `blocked` |
| `contract-drift` | 公共合同变更导致测试失效 | 先更新合同文档，再改用例 |
| `model-variance` | 同一用例重复运行结果不稳定 | 记录 flake，提高重复次数或调整断言 |
| `security-boundary` | 越权、泄漏、注入或隔离失败 | 高优先级登记，保留证据 |
| `not-run` | 明确没有执行 | 不能写成通过或失败 |

调试时完整阅读错误和堆栈；先稳定复现，再一次只验证一个假设。连续三次修复失败时停止打补丁，重新讨论架构或合同。不用重试掩盖 flake；重试后仍要报告首轮失败。

## 报告

必须写清：

- 结论：`PASS` / `FAIL` / `BLOCKED` / `NOT_RUN` / `INCONCLUSIVE` / `EXPECTED_FAIL`
- 验证范围、纳入的测试层、明确排除的范围
- 命令、工作目录、退出码、测试数量（通过/失败/跳过）
- 报告、trace、截图、日志路径
- 本次直接观察到的事实
- 失败分类、复现命令、期望 vs 实际、最小证据
- 未覆盖与阻塞、剩余风险、建议下一步

不要写“应该通过了”“看起来没问题”“理论上可以”。要么给命令和输出，要么写 `NOT_RUN` / `BLOCKED` / `INCONCLUSIVE`。

## 禁止事项

- 禁止默认修改生产代码来让测试通过。
- 禁止用日志文本作为断言依据；日志只用于诊断。
- 禁止用 mock 冒充真实 HTTP、SSE、Replay、Artifact 或数据库链路。
- 禁止把 `expected-fail`、`blocked`、`skipped` 或零测试收集当作通过。
- 禁止在没有人工审核的情况下把 AI 生成的 gold 直接设为 `active`。
- 禁止在失败运行后更新 baseline。
- 禁止为了让单题通过而修改生产 Prompt、工具实现或断言。
- 禁止把像素 diff 默认作为硬门禁。
- 禁止在 fixture 中写入真实 token、密码、私钥或生产数据。
- 禁止未经授权执行生产写操作、删除数据或破坏性命令。
- 禁止把测试通过说成用户最终验收通过。

## 完成定义

只有同时满足以下条件，才能说“本次测试工作完成”：

- 验证清单覆盖了主要主张和风险，或有明确的范围外说明
- 测试放在正确的层，每个新增/修改测试都能说出它捕获的故障
- 回归测试先看见失败，再看见通过
- 选定命令在本次任务中重新运行过
- 报告包含命令、退出码、测试计数和证据路径
- 失败已分类，未解决项有 owner 或交接
- `expected-fail` 没有被计入通过
- 剩余风险和未覆盖范围写清楚
