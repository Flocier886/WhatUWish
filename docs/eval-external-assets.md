# 外部评测资产准入与适配

> 日期：2026-11-22。定位：说明本项目如何登记、校验、适配和运行外部评测资产。
> 本文是 `docs/eval-suite-expansion-design.md` 第 11 节的落地手册，不修改生产代码。

## 1. 为什么需要外部资产

评测集不是只靠自造用例堆数量。外部资产能提供：

- 已经过社区或上游项目检验的任务、fixture 和对抗样本。
- 更成熟的指标口径，例如 MRAG 的 top-k recall、BrowserSkill 的 site/response/adapter 分层。
- 可追溯的来源、许可证和版本，避免“凭印象参考”。

但外部资产不能直接冒充本站验收。它们只提供输入、fixture、任务步骤和评分维度；
本站的断言、工具合同、Live/Replay/Artifact 合同必须重写。

## 2. 准入规则

### 2.1 manifest

所有外部资产必须登记在：

`WhatUWish-app/src/test/resources/evaluation/external/manifest.json`

每个资产至少包含：

| 字段 | 含义 |
|---|---|
| `id` | 稳定资产 ID，用例 `provenance.source` 必须引用它 |
| `title` | 资产名称 |
| `kind` | `dataset-format` / `browser-eval` / `task-catalog` 等 |
| `status` | `active` / `registered-not-run` / `retired` |
| `license` | 许可证或用户授权的复用说明 |
| `upstreamUrl` | 上游地址；本地副本可用 `local:` 前缀 |
| `upstreamCommit` | 上游 commit 或版本标识 |
| `localPath` | 本地副本根目录（可选） |
| `files` | 代表性文件及 SHA-256 |
| `adaptation` | 借用了什么、改写了什么 |
| `owner` / `reviewDue` | 负责人和复核日期 |

`EvalExternalManifestTest` 会校验：

- `id` 唯一、必填字段非空、状态合法。
- `active` 资产必须登记可校验的文件。
- 本地副本存在时，文件 SHA-256 必须与 manifest 一致。
- manifest 不得包含 `apiKey`、`token`、`password`、`secret`、`credential`、`privateKey` 等凭据字段。

### 2.2 用例 provenance

`suite=external` 或 `tags` 包含 `external` 的用例必须提供：

```json
"provenance": {
  "source": "mrag-qrels-format",
  "license": "Master project internal reference (user-authorized reuse)",
  "upstreamId": "q_004",
  "adaptation": "仅借用 query_id 和问题文本；断言和工具合同按本项目重写。",
  "upstreamUrl": "local:D:/JavaStudy/ai-agent-master-02/ai-agent-master/cute-tool/cute_tool/tool/mrag/eval",
  "upstreamCommit": "e4a51869736ff2073678aa705ec7f20a61478342"
}
```

`EvalCaseLoader` 会拒绝：

- 缺少 provenance 的 external 用例。
- `source/license/upstreamId/adaptation` 为空的用例。
- `source` 未在 manifest 登记的用例。
- 没有 `owner` 的 external 用例。

外部用例默认放在 `evaluation/suites/external/`，使用独立入口、独立报告和独立 baseline，
不混入核心 smoke/capability 通过率。

## 3. 已登记资产

| 资产 | 状态 | 用途 | 说明 |
|---|---|---|---|
| `mrag-qrels-format` | `active` | 只复用 MRAG `queries.jsonl` / `qrels.jsonl` 格式与 top-k recall 指标 | 测试对象是旧文本 RAG，不覆盖多模态 |
| `browserskill` | `registered-not-run` | 确定性浏览器 case schema、suite 分层、site/response/adapter 断言 | 本项目尚未接入 BrowserSkill |
| `opencli-autoresearch` | `registered-not-run` | browse task 任务步骤与确定性命令层思路 | 浏览器链路未稳定，暂不生成可执行用例 |

BrowserSkill 和 OpenCLI autoresearch 是二选一的产品路线，不同时接入。
在接入前只登记、不运行真实用例，不能用 Playwright 自测冒充 BrowserSkill 验收。

已适配的 MRAG Agent 用例：

- `external.rag-mrag-q001`：CPU 高与锁竞争/自旋/线程池归因。
- `external.rag-mrag-q002`：GC 频繁的 Young/Full GC、metaspace、promotion 归因。
- `external.rag-mrag-q004`：Redis 慢查询多因素归因。
- `external.rag-mrag-q005`：MySQL 慢查询、锁等待、连接池与 Hikari/Too many connections 边界。
- `external.rag-mrag-q007`：Pod 重启多根因排查。
- `external.rag-mrag-q008`：Spring 启动慢、循环依赖、配置绑定、外部依赖与 lazy-init/warmup。

2026-11-22 external 当前为 6 条用例；q_001/q_002/q_004/q_005/q_007/q_008 均 2/2 PASSED，flake 0，judge 分数 0.9–1.0。

## 4. MRAG 适配

### 4.1 数据格式

沿用 master MRAG 的 JSONL 字段：

`queries.jsonl`

```json
{"query_id":"q_004","question":"Redis 请求慢时...","requires_retrieval":true}
```

`qrels.jsonl`

```json
{"query_id":"q_004","canonical_key":"source:rag_eval_redis_connection_pool.txt#0","grade":3}
```

### 4.2 有意的差异

- `canonical_key` 使用旧 RAG 的 `source:file#chunkIndex`，而不是 MRAG 的 `text:filename:hash`。
  原因是本项目旧 RAG 的稳定定位是 source/chunk；强行套用文本 hash 会把适配问题误判成检索失败。
- 只实现 Java 侧的 loader、指标和报告，不复制 master 的 Python runner。
- 只对 `requires_retrieval=true` 且 `grade >= minRecallGrade` 的 qrel 计分。

这些差异必须写在 manifest 的 `adaptation` 和用例 `provenance.adaptation` 中。

### 4.3 指标

`MragRecallEvaluator` 按 master `metrics.py` 的口径计算：

- 每个 query 只要 top-k 内出现任一 gold evidence 就算命中。
- 输出 `top1/top3/top5/top10`、`matchedQueries`、`evaluatedQueries`。
- 支持 `minRecallGrade` 过滤弱相关证据。

### 4.4 报告与 baseline

- 报告：`target/eval-reports/mrag-external/mrag-external-report.{json,md}`
- baseline：`evaluation/baselines/mrag-mrag-external-baseline.json`
- 默认容差 0.05，可用 `mrag.eval.baselineTolerance` 覆盖。

## 5. 运行

离线合同与指标自测：

```powershell
mvn -pl WhatUWish-app -am -DskipTests=false `
  "-Dtest=EvalExternalManifestTest,MragRecallEvaluatorTest" `
  "-Dsurefire.failIfNoSpecifiedTests=false" test -q
```

MRAG 离线检索评测（真实 pgvector/ES/embedding）：

```powershell
mvn -pl WhatUWish-app -am -DskipTests=false `
  "-Dreactor.browser-relay.enabled=false" `
  "-Dtest=MragQrelsOfflineEvaluationTest" `
  "-Dmrag.eval.stages=vector_only,rag_enhanced" `
  "-Dmrag.eval.assertBaseline=true" `
  "-Dsurefire.failIfNoSpecifiedTests=false" test -q
```

外部 Agent 用例（真实 Java 运行）：

```powershell
mvn -pl WhatUWish-app -am -DskipTests=false `
  "-Deval.runtime.live=true" `
  "-Deval.suite=external" `
  "-Deval.case=external.rag-mrag-q004" `
  "-Dtest=RuntimeExternalEvalTest" `
  "-Dsurefire.failIfNoSpecifiedTests=false" test -q
```

也可以用技能脚本：

```powershell
& .codex/skills/agent-eval-suite/scripts/run-eval.ps1 -Mode external -Case external.rag-mrag-q004
& .codex/skills/agent-eval-suite/scripts/run-eval.ps1 -Mode rag -AssertRagBaseline -AssertMragBaseline
```

`rag` 模式默认同时运行旧 RAG 离线指标和 MRAG 外部指标。rerank 服务不稳定时可用
`$env:EVAL_MRAG_STAGES='vector_only'` 只跑向量检索，报告会明确缺少 enhanced 阶段。

外部 Agent 用例建议开启 judge（`EVAL_JUDGE_API_KEY`）。未开启时，
`rubric_score_at_least` 会返回 `UNVERIFIED`，用例可能以 `PASSED_WITH_UNVERIFIED` 结束；
这不算质量通过，只是硬断言通过。`external.rag-mrag-q004` 允许 `workspace_*` 作为
答案草稿/回读工具，但仍禁止 `file_search`、`file_read`、`directory_list` 等宿主机回退。

## 6. 新增外部资产的步骤

1. 确认许可证或用户授权，记录上游 URL、commit 和本地路径。
2. 计算代表性文件的 SHA-256，登记到 manifest；不要登记整个仓库。
3. 在 `adaptation` 中写清楚借用了什么、改写了什么、为什么。
4. 先建 `planned` 用例或独立离线测试，用 `expected-fail`/`planned` 验证适配性。
5. 真跑至少 2 次，确认稳定后再转 `active`，并写独立 baseline。
6. 更新本文档、`docs/eval-suite-expansion-design.md` 和 `docs/eval-known-issues.md`。

## 7. 禁止事项

- 不引入未授权数据、真实凭据、生产用户数据或无法固定版本的上游快照。
- 不把外部 gold 直接写成 `active`；必须先验证适配性。
- 不用外部资产的内部测试套件冒充本站验收。
- 不把外部页面/API 的实时漂移当作产品回归；需要固定版本或本地快照。
- 不在 manifest 或 fixture 中写 token、密码、私钥。
- 不因为外部资产失败就修改生产 Prompt、工具实现或本站断言。

## 8. 当前环境备注

2026-11-22 运行 MRAG 离线评测时，rerank 端点 `http://192.168.100.128:6006/v1/rerank`
多次 `request timed out`，enhanced 阶段按产品既有逻辑回退到未重排结果。因此该次
`rag_enhanced` 指标与 `vector_only` 相同，不能据此判断 rerank 质量。该环境问题登记在
`docs/eval-known-issues.md` 的 `KI-ENV-001`。
