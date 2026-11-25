# 评测工具与外部实现审计

> 目的：回答“能不能像 master 引入 BrowserSkill 那样，借外部评测框架/工具来构建本项目评测集”。本文件记录候选、许可证、适配度和取舍。核验日期：2026-11-21。

## 1. 外部候选

| 项目 | 语言 | 许可证 | 规模/活跃度 | 对本项目的价值 | 决策 |
|---|---|---|---|---|---|
| `UKGovernmentBEIS/inspect_ai` | Python | MIT | 3.3k stars，2026-11-20 活跃 | Task/Solver/Scorer、sandbox、日志和失败语义设计成熟，适合 Agent 评测参考 | 借鉴架构，后续可做 Python sidecar |
| `confident-ai/deepeval` | Python | Apache-2.0 | 19.5k stars，2026-11-19 活跃 | 50+ LLM/RAG/Agent 指标、G-Eval、pytest 风格 | 借鉴指标与 rubric，质量评分可 sidecar |
| `explodinggradients/ragas` | Python | Apache-2.0 | 16.3k stars，2026-11-14 活跃 | Faithfulness、answer relevancy、context precision/recall | 借鉴 RAG 指标，不替换现有旧 RAG 评测 |
| `promptfoo/promptfoo` | TypeScript | MIT | 27.5k stars，2026-11-21 活跃 | 声明式 YAML 评测、断言、红队、CI 对比 | 后续红队/提示词回归可选 |
| `microsoft/playwright` | TypeScript/Java | Apache-2.0 | 100k stars，2026-11-21 活跃 | 前端与浏览器端到端验证 | 后续 UI/浏览器套件采用 |
| `testcontainers/testcontainers-java` | Java | MIT | 8.7k stars，2026-11-19 活跃 | 可重复的 MySQL/Redis/MinIO 测试环境 | 后续 CI 隔离采用 |
| `networknt/json-schema-validator` | Java | Apache-2.0 | 1.1k stars，2026-11-20 活跃 | 用例 JSON Schema 校验 | 首版手写校验，后续可替换 |
| `allure-framework/allure-java` | Java | Apache-2.0 | 389 stars，2026-11-20 活跃 | 丰富测试报告 | 首版用 JSON/Markdown，后续可选 |
| `langfuse/langfuse` | TypeScript | MIT | 未核验（API 限流） | LLM 可观测与评测平台 | 不采用，避免与 Ledger/Replay 重复 |
| `Arize-ai/phoenix` | Python/TS | Apache-2.0 | 未核验（API 限流） | LLM 可观测与评测平台 | 不采用，避免与 Ledger/Replay 重复 |

## 2. master 内部可借鉴的实现

### 2.1 BrowserSkill 浏览器评测

路径：`D:\JavaStudy\ai-agent-master-02\ai-agent-master\BrowserSkill\evals\browser`

- 9 个 case、8 个 fixture，分 `core / matrix / regression / stress / manual`。
- case 是 JSON，包含 `prompts`、`coverage`、`assertions.site`、`assertions.response`、`assertions.adapter`、`smoke.steps`。
- `oracle.mjs` 分别验证站点事件、回答文本和 adapter 证据；adapter 证据缺失时标 `unverified`，不冒充通过。
- fixture 页面由 seed 驱动，结果目录被 Git 忽略。
- 真实运行 CLI、daemon、扩展和本地页面，不是 mock。

可借鉴：case schema 分层、`unverified` 语义、suite 分层、fixture 自动发现、结果目录隔离。

### 2.2 MRAG 召回评测

路径：`D:\JavaStudy\ai-agent-master-02\ai-agent-master\cute-tool\cute_tool\tool\mrag\eval`

- `dataset.py`、`models.py`、`trace.py`、`metrics.py`、`runner.py`、`cli.py`。
- 数据集包含 `queries.jsonl` 和 `qrels.jsonl`，支持 manifest 导出。
- 指标按阶段统计 top1/top3/top5/top10 recall。
- CLI 支持 `export-manifest` 和 `recall`，真实连 Qdrant 和模型。

可借鉴：query/qrel 分离、稳定 canonical key、分阶段 trace、CLI 入口、人工标注 manifest。

### 2.3 测试基线

路径：`D:\JavaStudy\ai-agent-master-02\ai-agent-master\cute-tool\tests\BASELINE.md`

- 明确记录“允许存在的失败”、环境性 flaky、修复项和复现命令。
- 不把环境问题伪装成产品通过，也不让已知失败阻塞全部工作。

可借鉴：`expected-fail`、`blocked`、环境指纹和 flaky 记录。

### 2.4 OpenCLI autoresearch 两层测试

路径：`D:\JavaStudy\ai-agent-master-02\ai-agent-master\adapter-host\autoresearch`

- Layer 1：确定性命令测试，直接执行浏览器命令并用 judge 判断输出，不调用 LLM。
- Layer 2：让 Claude Code 带 `opencli-browser` skill 自主完成任务，做 skill E2E 测试。
- `browse-tasks.json` 定义任务步骤和 judge；`eval-browse.ts` / `eval-skill.ts` 分别执行两层。
- 有 `baseline-browse.txt`、`baseline-skill.txt`、`results/`，并统计通过率、耗时和成本。

可借鉴：确定性层与 Agent 层分离、任务 JSON、judge 类型、baseline、结果目录隔离，以及“命令可靠不等于 skill 可用”的分层判断。

注意：这是 OpenCLI 子项目的测试基础设施，不是 master 自己的 Java/Python Agent 评测系统，不能直接替代本项目 harness。

### 2.5 skill-creator 的 skill eval 方法

路径：`D:\JavaStudy\ai-agent-master-02\ai-agent-master\runtime\skills\skill-creator`

- 为 skill 准备真实测试 prompt，保存到 `evals/evals.json`。
- 同一任务同时跑 with-skill 和 without-skill/old-skill，比较通过率、耗时和 token。
- 用 grader 逐条判断 assertion，保留 evidence；聚合为 benchmark，分析方差和非区分性断言。
- 先小规模迭代，再扩大测试集。

可借鉴：以后评估 `test-engineer` skill 本身时，使用 with-skill/baseline 对照、结构化 assertion、evidence 和方差分析；不要只凭“看起来不错”判断 skill 质量。

### 2.6 社区 QA / Playwright skill 候选

以下候选适合作为方法论和浏览器操作参考，不作为本项目核心评测引擎：

- [naodeng/awesome-qa-skills](https://github.com/naodeng/awesome-qa-skills)：AI-native QA skill 体系，包含功能测试、测试设计、缺陷报告等方向。
- [cowork-os/CoWork-OS](https://github.com/cowork-os/CoWork-OS) 的 `playwright-qa`：浏览器真实操作、截图、交互、控制台和响应式检查。
- [vasilyu1983/AI-Agents-public](https://github.com/vasilyu1983/AI-Agents-public) 的 `qa-testing-playwright`：Playwright E2E/API、fixture、认证、flake 调试和 CI。
- [microsoft/playwright](https://github.com/microsoft/playwright)：官方浏览器自动化底座，可配合 Playwright CLI 或 MCP 使用。

使用前必须审阅 `SKILL.md`、脚本和许可证，固定版本，禁止直接接触真实凭据或修改生产代码。

## 3. 本项目的取舍

### 3.1 首版不直接依赖 Python 评测框架

原因：

- 被测主体是 Java/Spring 运行时，首版 harness 需要直接读取 Ledger、Replay、Artifact 和 Runtime Event。
- 引入 Inspect AI/DeepEval 会新增 Python 服务、模型配置和跨语言协议，首版成本高于收益。
- 项目已有 Python 工具服务，后续做质量评分 sidecar 时再引入更合适。

### 3.2 首版技术栈

- Java 17 + JUnit 4 + Jackson：与现有测试和构建一致。
- 手写 `EvalCaseLoader` 和断言注册表：不新增构建依赖，快速失败。
- JSON + Markdown 报告：不依赖外部平台，便于 CI 和人工审阅。
- `RuntimeHttpEvalRunner`：连接真实运行的 Java 应用、Python 工具服务和对象存储，不是 mock。

### 3.3 后续可选增强

- `networknt/json-schema-validator`：用例数量增长后替换手写校验。
- `Testcontainers`：让 MySQL/Redis/MinIO 在 CI 中可重复。
- `Playwright`：前端和浏览器操作套件。
- `promptfoo`：红队和提示词回归。
- `Inspect AI` / `DeepEval` / `RAGAS`：Python sidecar，用于质量评分和 RAG 指标。
- `Allure`：需要更丰富的测试报告时接入。
- `test-engineer` skill：基于 `skill-creator` 的 with-skill/baseline 方法单独评估，不把通用社区 QA skill 直接当项目合同。

## 4. 结论

外部框架值得借，但不适合直接当首版核心。最稳妥的路径是：

1. 借 master 的 case/oracle/coverage/unverified 结构和 BrowserSkill/MRAG 的分层方式。
2. 用 Java 自建与 Ledger/Replay/Artifact 深度适配的 harness。
3. 质量评分和浏览器/UI 评测在第二阶段按需引入 Python/Playwright sidecar。
4. 不引入 Langfuse/Phoenix 这类可观测平台，避免与现有 Ledger/Replay 权威模型冲突。
