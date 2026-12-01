# WhatUWish

基于 Spring AI 的多模块 ReAct Agent 工作台：Java 17 + Python FastAPI + React。

## 模块职责

| 模块 | 职责 |
| --- | --- |
| WhatUWish-api | 对外接口与 DTO |
| WhatUWish-trigger | HTTP / SSE 入口 |
| WhatUWish-case | 应用编排（Runtime Event、Run 生命周期） |
| WhatUWish-domain | Agent 运行时、ledger/memory/artifact、工具与技能 |
| WhatUWish-infrastructure | 数据访问、对象存储、外部适配器 |
| WhatUWish-types | 共享类型与异常 |
| WhatUWish-tools-python | FastAPI 工具服务（web_search / web_fetch / artifact_* / rich tools） |
| frontend | React + Vite 工作台 |

## 构建与验证

- Java 编译：`mvn -o -q -DskipTests test-compile`
- Java 测试：`mvn -o test -DskipTests=false -Dtest=<Class> -Dsurefire.failIfNoSpecifiedTests=false`（`WhatUWish-app` 默认 `skipTests=true`，不显式关闭会静默跳过全部测试）
- 前端：`cd frontend && npx vitest run` / `npm run build` / `npm run lint`
- Python：`cd WhatUWish-tools-python && python -m pytest app/tests -q`
- OpenSpec：`openspec validate --all`
- 全量顺序验证：`/verify`

## 硬约束

- 本地配置“可读不可传”：`application-dev.yml`、`application-prod.yml`、`application-test.yml`、`WhatUWish-tools-python/config/application.local.yaml`、`.env*` 等本地/测试环境配置**允许在本地读取**，用于开发、联调、测试与验收；但**不得提交或上传到仓库**（保持 Git 忽略，不 `git add`）。读取时不得把密钥值回显到对话、证据文件、日志或提交信息中，证据只记录非敏感字段。Java 私密配置只写在 `WhatUWish-app/src/main/resources/` 下对应环境的 profile 文件（`application-dev.yml`、`application-prod.yml`、`application-test.yml` 等），不得另设 `config/application.local.yml`。
- 不推送、不 `reset --hard`、不 `clean`、不 `mvn clean`（多窗口共享工作树，`target/` 为共享增量产物）。
- 多窗口协作时只改自己负责的路径，提交前用 `git diff --cached --name-only` 核对；禁止 `git add -A` / `git add -u` / `git add .`。
- ledger / memory / artifact 职责分离；工具 observation 是 agent 能力的一部分，不能只返回“成功/失败”。
- 前端只消费后端 Runtime Event / Replay 与文件服务 API，不读数据库、`storageKey` 或 Artifact 正文。
- 测试通过不等于用户验收；没有证据的结论写 `NOT_RUN` / `BLOCKED`，不伪造通过。

## Harness 工程（重要规则不靠记忆）

- 对话与上下文会被压缩；重要规则必须落到 `CLAUDE.md`、`.claude/skills/**`、`docs/**`、模板/清单/测试/钩子之一。只在对话里说，视为未记录。
- 发现角色、流程、门禁或验收缺口时，当轮更新对应文件，并在技能变更记录加一行；不等待下次提醒。
- 每个 Wave 收口做一次“规则落盘审计”：列出只存在于聊天/摘要中的约定，逐条落盘或删除。
- 详见 `docs/harness-engineering.md`。

## 入口

- 协作约定与当前阶段：`AGENTS.md`
- 功能交接：`docs/*-handoff.md`
- 变更记录：`openspec/`（本地，不进 Git）
- 设计角色与门禁：`.claude/skills/ui-designer`、`docs/design/design-rubric.md`
- 测试与评测技能：`.claude/skills/project-test-engineer`、`.claude/skills/agent-eval-suite`
