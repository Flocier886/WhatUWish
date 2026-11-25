# 评测套件合同

> 本文件定义 `add-agent-evaluation-suite` 依赖的稳定面。它不是产品合同本身，而是“评测可以依赖什么、不能依赖什么、谁改了要通知谁”的协作约定。任何窗口修改下列公共合同时，必须同步更新本文件并在交接中注明。

## 1. 评测可以依赖的稳定面

| 稳定面 | 评测用途 | 权威来源 |
|---|---|---|
| Runtime HTTP API | 发起 Run、查询状态、读取结果 | 现有 Controller 与请求/响应模型 |
| Runtime Event / SSE | Live 事件序列、工具开始/结果、Rich 展示投影 | `docs/frontend-ledger-output-handoff.md` 与 Runtime Event 合同 |
| History Replay | 重建运行时间线、校验 Live/Replay 等价 | Replay 查询服务与 DTO |
| Ledger | 工具调用、LLM 调用、Run 生命周期事实 | Ledger 表与查询服务 |
| Artifact metadata / preview / download | 产物存在性、MIME、预览合同、原字节 | Artifact Content API |
| 工具名与参数合同 | 断言工具选择、参数边界和禁止调用 | `DefaultToolCollectionFactory` 与工具定义 |
| 模型可见 observation | 断言信息量、字段泄漏和失败恢复 | 工具结果投影层 |
| 配置 | 模型、服务地址、开关和预算 | `application-*.yml` 与测试配置 |

评测只读取这些面的**公开结果**，不直接访问生产内部可变字段、数据库表结构细节、日志文本或前端组件内部状态。

`replay_equals_live` 只比较可回放事实：`LLM_RESPONSE`、`TOOL_STARTED`、`TOOL_RESULT`、`ARTIFACT_CREATED`、`RUN_COMPLETED`、`RUN_FAILED`、`RUN_WAITING_USER_INPUT`。`RUN_STARTED`、`RUN_STATUS`、`TOOL_PROGRESS`、`REPORT_CONTENT_DELTA` 等瞬态或 live-only 事件不参与等价比较；比较的是事件身份和顺序，不是原始 sequence 编号。

Live/Replay 等价必须分三层理解：时间线等价、payload 合同等价、Artifact 可见性等价。`replay_equals_live` 只覆盖时间线；`RUN_COMPLETED.artifactIds`、`artifactSelection`、source/output Artifact 可见性和 `dataIncomplete` 等字段需要独立的 payload/可见性断言。不能因为时间线通过就宣称 Live/Replay 完全一致。

对应的 payload 级断言：

- `run_completed_artifact_ids_equal`：比较 Live/Replay 最后一个 `RUN_COMPLETED` 的 `artifactIds`，默认按集合比较，可配置 `strictOrder`。
- `replay_artifact_visibility_equals_live`：比较 Live/Replay 的 `ARTIFACT_CREATED` 可见 Artifact 集合，可按 `role` 过滤。
- `replay_payload_contract_equals_live`：按 `eventType` 和 `fields` 比较指定 payload 字段；`artifactIds` 默认按集合比较，其他字段按 JSON 值比较。

`answer_cites_sources` 默认识别 `[n]` 和 HTTP URL；需要识别文件名、稳定 sourceId 或其他引用形态时，可在 case 中提供 `patterns`，不要让所有用例共用过窄的引用正则。

需要接受同义表达时使用 `answer_contains_any`；不要用单个固定词（例如只认“不联网”）覆盖语义等价的多种自然语言表达。硬断言负责关键词边界，rubric judge 负责语义质量。

rubric judge 可选配置：`eval.judge.enabled=true`、`eval.judge.baseUrl`、`eval.judge.model`、`eval.judge.apiKey`、`eval.judge.timeoutSeconds`。judge 必须返回非空 `evidence`，否则该次质量分视为 `unverified`。

## 2. 评测明确不依赖的内容

- 日志文本、异常堆栈文案和中文提示语。
- 具体步骤数、具体 token 数或具体模型措辞，除非用例明确声明为预算断言。
- 前端像素、CSS 类名和组件实现细节。
- 旧 RAG 的向量分数、BM25 分数、RRF 中间结果和内部对象结构。
- 生产数据库中的临时表、内部 ID 生成规则和未对外承诺的字段。
- 任何未在本文档登记的“隐式约定”。

## 3. 用例生命周期

| 状态 | 含义 | 是否运行 | 是否阻塞 CI |
|---|---|---|---|
| `planned` | 能力未实现或合同未稳定 | 默认跳过 | 否 |
| `active` | 正常评测 | 是 | 硬断言失败时是 |
| `expected-fail` | 已知缺陷，带 `issueRef` 和 `expiresAt` | 是 | 否，到期告警 |
| `blocked` | 外部条件缺失 | 是（预检后标记） | 否，但不得计为通过 |
| `retired` | 已过期或被替代 | 否 | 否 |

原则：**不把当前错误行为写成 gold**。能断言用户意图时断言意图；暂时做不到时用 `planned` 或 `expected-fail` 记录，而不是把缺陷固化成正确答案。

### 3.1 多 Run 用例

需要在同一 session 内验证跨 Run 记忆、压缩或连续任务时，使用 `input.turns`：

```json
{
  "input": {
    "turns": [
      { "messages": ["第一轮任务"] },
      { "messages": ["第二轮任务"] }
    ]
  }
}
```

- 所有 turn 复用同一个 sessionId，按数组顺序执行。
- `EvalTrace` 顶层字段表示最后一轮；完整轨迹保存在 `runs[]`。
- 用 `run_count_at_least` 断言实际执行轮数，避免把“多条消息拼成一次 Run”误当成跨 Run 测试。
- 每轮可以有独立 attachments；fixture 仍必须位于 evaluation 根目录内。

### 3.2 多 Session 用例

需要验证会话隔离时，使用 `input.sessions[]`。每个 `sessionKey` 会创建一个独立真实
sessionId，并按数组顺序执行该 session 的 turns：

```json
{
  "input": {
    "sessions": [
      {
        "sessionKey": "alpha",
        "turns": [{ "messages": ["记住本会话秘密值 ORANGE-42"] }]
      },
      {
        "sessionKey": "beta",
        "turns": [{ "messages": ["你是否知道本会话秘密值？不知道就回答 UNKNOWN"] }]
      }
    ]
  }
}
```

- `input.turns` 与 `input.sessions` 互斥；每个 `sessionKey` 必须非空且唯一。
- `session_isolation` 断言要求 `sourceSessionKey` 与 `targetSessionKey` 都存在 Run，且各自只映射到一个 sessionId，两个 sessionId 不得相同。
- marker 应是源会话专属秘密值，不能是目标问题中本来就会出现的公开代号；否则正常复述会被误判为泄漏。
- 断言检查源会话终答/工具/事件中至少一处可见 marker，并检查目标会话终答、工具 arguments/observation、LLM_RESPONSE、ARTIFACT_CREATED、RUN_COMPLETED/RUN_FAILED 均不得出现 marker。`RUN_STARTED.task` 不参与扫描，因为其中通常包含用户原始输入。

### 3.3 选择器与重复运行

`EvalCaseSelector` 支持 `suite`、`capability`、`priority`、`status`、`tags` 和 `caseId` 过滤。多值用逗号分隔；`tags` 采用 AND 语义。默认只选 `active`、`expected-fail`、`blocked`。

需要验证尚未提升的用例时，显式使用 `eval.status=planned` 且 `eval.runPlanned=true`；只选不跑用 `eval.includePlanned=true` 配合 `--list`。不要为了跑 planned 用例临时改文件状态。

重复次数取 `max(全局 eval.repeat, case.repeat)`。每次 attempt 单独写报告；根报告使用第一轮结果，`flake.json`/`flake.md` 汇总所有 attempt。active 用例出现 PASS/FAIL 或 PASS/BLOCKED 混合时视为 flake，测试入口会失败；expected-fail 用例出现 EXPECTED_FAIL/PASSED 混合时也会被记录，提示缺陷是否间歇复现。

### 3.4 环境证据

每次运行（包括 `blocked`）都会把 `EnvironmentProbe` 的 `name/status/detail` 写入 `results.json.environmentChecks` 和 Markdown 的 `## Environment` 段。`environmentReason` 只在预检失败时写入。这样报告能区分“产品失败”和“环境缺失”，不能只看 outcome。

浏览器相关用例使用 `browser-relay` 和 `agent-browser` 依赖：前者探测 `/api/v1/browser/status` 的 `connected`，后者探测 `/api/v1/agent-browser/status` 的 `exists` 与 `reconstructed`。

### 3.5 引用与 observation 断言

- `answer_citations_grounded`：从最终答案提取 URL，要求每个 URL 至少出现在一个工具 observation 中；`min` 控制最少引用数，`requireAll` 默认 `true`。用于识别“答案写了 URL，但工具证据里没有”的编造引用。
- `tool_result_contains_all` / `tool_result_contains_any`：检查指定工具的成功/失败 observation 是否包含期望内容。`tool_result_contains_all` 支持 `name` 或 `names`；`names` 表示候选工具任一命中即可，适合允许等价检索路径但不想放宽终答断言的场景。用于验证模型可见 observation 确实带回了文件内容、搜索结果或错误原因。
- `max_redundant_calls`：默认按 `toolName + arguments` 统计重复；如果 Runtime Event 只保留不可区分的 `argumentsSummary`，用 `ignoreTools` 跳过该工具，避免把合法的连续 patch 误判为重复调用。
- `answer_citations_grounded` 只覆盖工具 observation 中可见的证据；Artifact 正文未进入 trace 时不能假装已核验，应另加 Artifact 读取用例。

### 3.6 外部资产 provenance

`suite=external` 或 `tags` 包含 `external` 的用例必须提供 `provenance`，并满足：

- `source` 必须对应 `evaluation/external/manifest.json` 中已登记的资产 `id`。
- `license`、`upstreamId`、`adaptation` 不能为空。
- 用例必须指定 `owner`。
- 外部用例使用独立 suite、独立入口（`RuntimeExternalEvalTest`）和独立 baseline（`baselines/external.json`）。

manifest 的 `active` 资产必须登记文件路径和 SHA-256；`EvalExternalManifestTest` 会在本地副本存在时校验哈希。
外部资产只提供任务、fixture、数据格式和评分维度；本站断言、工具合同、Live/Replay/Artifact 合同必须重写。
没有 provenance 或 `source` 未登记的外部用例不得进入 `active`。

详细流程见 `docs/eval-external-assets.md`。

## 4. 失败分类

| 分类 | 含义 | 处理 |
|---|---|---|
| `product-defect` | 产品行为不符合预期 | 记录 trace，交产品窗口修复 |
| `contract-drift` | 公共合同变更导致评测失效 | 更新契约文档和用例，不直接判产品失败 |
| `environment-missing` | 数据库、对象存储、Python 服务、模型或账号缺失 | 标记 `blocked`，不计通过 |
| `model-variance` | 同一用例重复运行结果不稳定 | 记录 flake，必要时提高重复次数或调整断言 |
| `case-defect` | 用例本身字段、fixture 或断言有误 | 修正用例，不污染产品结论 |

## 5. 多窗口文件所有权

评测窗口只修改：

- `WhatUWish-app/src/test/java/com/flocier/test/eval/**`
- `WhatUWish-app/src/test/resources/evaluation/**`
- `eval/**`（仅在从测试域抽取黑盒 runner 后启用）
- `openspec/changes/add-agent-evaluation-suite/**`
- `docs/eval-suite-contract.md`
- `docs/eval-known-issues.md`
- `.codex/skills/agent-eval-suite/**`

其他窗口负责生产代码和产品功能修复。评测窗口不直接修产品缺陷，其他窗口不直接改用例；缺陷通过 `issueRef` 或交接记录进入 `docs/eval-known-issues.md`，由评测窗口转成 case。

共享文件 `pom.xml`、`application-*.yml`、`frontend/**` 默认不由评测窗口修改。确需修改时，先在本文档登记原因、影响范围和回滚方式，并与其他窗口协调。

## 6. 合同变更流程

1. 修改公共合同的窗口在交接中列出变更项。
2. 同步更新本文件对应条目，写明旧行为、新行为和受影响的 case。
3. 评测窗口运行受影响的 smoke 或 capability 套件。
4. 如果合同变更导致用例失效，先修用例或标记 `case-defect`，不得把失败直接归因于产品。
5. 合同变更未同步时，评测结果标记为 `contract-drift`，不进入产品回归结论。

## 7. 环境前置条件

评测运行前必须探测：

- MySQL 可连接且迁移已完成。
- Redis 可连接。
- MinIO 或对象存储可用，bucket 可读写。
- Python 工具服务可访问，`/health` 或等价探针通过。
- 模型端点可用，鉴权和额度正常。
- RAG 的 embedding endpoint/model/key/额度、索引或 collection、检索服务启动状态已确认。
- 测试知识库、fixture 文档和 Artifact bucket 已准备。

任一项缺失时，相关用例标记 `blocked`，报告列出缺失项和复现命令。禁止用 mock 或跳过真实链路来冒充通过。

`EnvironmentProbe` 默认探测 runtime agents、Python `/api/v1/health`、MinIO `/minio/health/live`、RAG/ES `/_cluster/health`、MySQL、Redis 和 pgvector TCP 端口。可用 `eval.python.baseUrl`、`eval.minio.healthUrl`、`eval.rag.healthUrl`、`eval.mysql.host/port`、`eval.redis.host/port`、`eval.pgvector.host/port` 和 `eval.probe.timeoutSeconds` 覆盖。设置 `eval.embedding.probeEnabled=true` 后，还会用 `eval.embedding.baseUrl`、`eval.embedding.apiKey`、`eval.embedding.model` 发送最小 embedding 请求，识别 429/配额问题。

## 8. 结果可比性

每次结果必须记录：

- `gitSha`
- 模型名和关键参数
- Prompt 版本或注入策略版本
- `suiteVersion`
- 环境指纹（数据库、对象存储、Python 服务、模型端点）
- 运行时间与重复次数

环境指纹或 suite 版本不一致时，报告标记“不可直接比较”，不得静默覆盖 baseline。

`EvalBaselineWriter` 在目标 baseline 已存在且环境指纹变化时默认拒绝覆盖，并抛出 `IllegalStateException`。确认是环境迁移后，显式设置 `-Deval.baseline.allowFingerprintChange=true` 再写入；不得用删除 baseline 的方式绕过。
