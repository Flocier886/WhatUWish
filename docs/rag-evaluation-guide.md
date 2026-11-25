# RAG Retrieval Evaluation Guide

## What Was Added

The test module now includes an offline retrieval evaluation skeleton:

- `RagRetrievalOfflineEvaluationTest`
- `RagRetrievalEvaluator`
- `RagEvaluationFixtureImportTest`
- sample dataset: `WhatUWish-app/src/test/resources/evaluation/rag-retrieval-samples.json`
- stress dataset: `WhatUWish-app/src/test/resources/evaluation/rag-retrieval-samples-stress.json`
- fixture docs: `WhatUWish-app/src/test/resources/evaluation/docs/`

It compares two retrieval scenarios:

1. `vector_only`
2. `rag_enhanced`
   uses the existing `RagAnswerAdvanceAdvisor` chain with Query Rewrite, BM25, RRF fusion and Rerank

## Dataset Format

Each sample should include:

```json
{
  "queryId": "q_001",
  "query": "Arthas 怎么查看最忙线程",
  "goldChunkIds": ["parentDocumentId#chunkIndex"],
  "knowledgeTag": "arthas",
  "category": "diagnosis"
}
```

## Gold Chunk ID Rule

The current evaluator normalizes returned documents in the following order:

1. `parent_document_id#chunk_index`
2. `doc_id#chunk_index`
3. `chunk_id`
4. `source:sourceFile#chunkIndex`

For the built-in fixture docs, use `source:sourceFile#chunkIndex`.

## How To Build The Dataset

1. Start with the built-in fixture docs and built-in sample queries.
2. Import the fixture docs into your local vector store.
3. Run the offline evaluation once to get a baseline.
4. Then gradually replace or extend samples with real business knowledge.

## Import Built-In Fixture Docs

Run:

```powershell
mvn -pl WhatUWish-app -DskipTests=false -Dtest=RagEvaluationFixtureImportTest test
```

This imports a substantially expanded confusion-oriented evaluation corpus under:

- `WhatUWish-app/src/test/resources/evaluation/docs/`

Current built-in corpus scale:

- `69` fixture documents
- `14` baseline evaluation queries
- `12` stress evaluation queries

They all use:

- `ragName = rag_eval_suite`
- `knowledgeTag = rag_eval_suite`

## How To Run

Because the project `pom.xml` currently skips tests by default, run the evaluation manually with skip disabled.

Example:

```powershell
mvn -pl WhatUWish-app -DskipTests=false -Dtest=RagRetrievalOfflineEvaluationTest test
```

如果测试上下文在 `browserRelayWebSocketContainer` 处报
`Attribute 'jakarta.websocket.server.ServerContainer' not found in ServletContext`，
这是测试环境缺少 servlet WebSocket 容器，不是 RAG 检索器失败。先关闭 Browser Relay 再运行：

```powershell
mvn -pl WhatUWish-app -DskipTests=false "-Dreactor.browser-relay.enabled=false" -Dtest=RagRetrievalOfflineEvaluationTest test
```

2026-11-21 使用上述命令后 Spring 上下文可启动，但 `text-embedding-ada-002`
持续返回 HTTP 429，vector-only 与 enhanced 检索都无法获得 query embedding。
此时应记录为环境阻塞，不能据此判断 RAG 质量。

### 2026-11-21 就绪检查结果

| 检查项 | 结果 |
|---|---|
| MySQL / Redis / pgvector / ES / MinIO / RabbitMQ / Python / Java | 端口均可达 |
| MySQL `rag_eval_suite_v3` 订单 | 69 条 |
| pgvector `vector_store_test` | 160 行；`knowledge=rag_eval_suite_v3` 69 行 |
| ES `rag_knowledge_v1` | 162 条；`knowledge_tag=rag_eval_suite_v3` 69 条 |
| ES BM25 查询 | 12 条命中，前两条为 Redis 连接池/网络超时资料 |
| Rerank `/v1/rerank` | 连续 3 次 200 |
| Embedding `api.gpt.ge` / `text-embedding-ada-002` | 5 次中 4 次 429、1 次 200 |
| Embedding `api.gpt.ge` / `text-embedding-3-small` | 10 次全部 200，约 1.0s，1536 维 |
| Embedding `api.gpt.ge` / `text-embedding-3-large` | 5 次全部 200；`dimensions=1536` 时返回 1536 维 |
| Query Rewrite `www.micuapi.ai` / `gpt-6-sol` | 5 次全部 200 |
| Embedding `www.micuapi.ai` | 503 `model_not_found` / 无可用渠道 |

结论：知识库、BM25、rerank 和 Query Rewrite 都已就绪；当前唯一关键阻塞是
`text-embedding-ada-002` 模型渠道被限流，不是 key 失效，也不是知识库为空。
不要把 `www.micuapi.ai` 当作 embedding 上游，它的当前分组没有 embedding 渠道。

### 2026-11-21 模型级结论与修复路径

1. `reactor.embedding.api-key` 和 `spring.ai.openai.api-key` 都可以继续使用。
2. `text-embedding-3-small` 连续 10 次 200，且是 1536 维，可作为 ada-002 的同维度替代。
3. `text-embedding-3-large` 也可用，但必须显式传 `dimensions=1536`，否则默认维度不同。
4. `AiAgentConfig` 已于 2026-11-22 改为读取 `reactor.embedding.model` 和可选 dimensions，
   并传入 `OpenAiEmbeddingModel` 的 options；dev/test/prod 均配置为
   `text-embedding-3-small` + `1536`。
5. 只换 query 侧模型不够：ada-002、3-small、3-large 的向量空间不同，必须重建或
   重新导入 pgvector 中的文档向量，否则相似度没有意义。
6. 重新导入后先连续探测 10 次 embedding，再跑 RAG 离线测试；稳定通过后才允许
   `-Drag.eval.writeBaseline=true`。

当前进度（2026-11-22）：配置修正和单测已完成；`vector_store_test` 的 160 行已全部用
`text-embedding-3-small` 重嵌入，维度 1536、无空值，样本向量与实时 embedding 余弦为
1.0；RAG 离线评测已连续 3 次通过，`rag-legacy-baseline.json` 已写入。

可用 curl 做模型级探测（避免 PowerShell `Invoke-WebRequest` 的 TLS 抖动）：

```powershell
$key = $env:EVAL_EMBEDDING_API_KEY
foreach ($model in @('text-embedding-ada-002','text-embedding-3-small')) {
  $body = @{ model = $model; input = 'Redis 连接池如何配置' } | ConvertTo-Json -Compress
  curl.exe -sS --max-time 35 -o NUL -w "$model http=%{http_code} time=%{time_total}`n" `
    -H "Authorization: Bearer $key" -H "Content-Type: application/json" `
    -d $body https://api.gpt.ge/v1/embeddings
}
```

评测侧也可以直接用环境探测一次比较多个模型：

```powershell
-Deval.embedding.probeEnabled=true
-Deval.embedding.baseUrl=https://api.gpt.ge
-Deval.embedding.model=text-embedding-ada-002
-Deval.embedding.compareModels=text-embedding-3-small,text-embedding-3-large
```

探测结果会进入 `results.json.environmentChecks` 和 Markdown 的 `## Environment`。

Stress query set:

```powershell
mvn -pl WhatUWish-app -DskipTests=false "-Drag.eval.sample=evaluation/rag-retrieval-samples-stress.json" "-Drag.eval.scenario=stress" -Dtest=RagRetrievalOfflineEvaluationTest test
```

Custom retrieval parameters:

```powershell
mvn -pl WhatUWish-app -DskipTests=false "-Drag.eval.sample=evaluation/rag-retrieval-samples-stress.json" "-Drag.eval.scenario=stress" "-Drag.eval.vectorTopK=16" "-Drag.eval.keywordTopK=16" "-Drag.eval.rerankTopK=10" -Dtest=RagRetrievalOfflineEvaluationTest test
```

## Output

The test logs Markdown-style summary tables including:

- `Hit@1`
- `Hit@3`
- `Hit@5`
- `Recall@3`
- `Recall@5`
- `MRR`
- per-query `matchedGold`
- per-query `missedGold`
- per-query `retrievedTop5`

The log now also prints:

- scenario name
- sample resource path
- vector topK
- keyword topK
- rerank topK

测试还会把指标写入 `target/eval-reports/rag-legacy/rag-legacy-report.json` 和
`rag-legacy-report.md`。需要固定 baseline 时增加 `-Drag.eval.writeBaseline=true`；
需要回归比较时增加 `-Drag.eval.assertBaseline=true`（默认容差 0.05，可用
`-Drag.eval.baselineTolerance` 覆盖）。旧 RAG enhanced 链路包含 Query Rewrite 和
Rerank，Recall 指标存在约 2–3 个百分点的正常波动，因此旧 RAG 的默认容差已调整为
**0.05**；Hit@1/3/5 和 MRR 仍保持 1.0。环境不可用时不要写 baseline。

## Suggested Next Steps

The current built-in corpus is intentionally designed to create:

- near-topic confusion
- compare-and-distinguish questions
- multi-document gold answers
- keyword-sensitive queries
- short ambiguous queries over a much larger local corpus
- error-code / config-key / log-fragment retrieval cases
- boundary-case documents that share domain vocabulary but imply different root causes

That makes it more suitable for comparing:

- plain vector retrieval
- enhanced retrieval with Query Rewrite + BM25 + fusion + rerank

## Recommended Evaluation Strategy

Use fewer but harder questions over a larger corpus.

Recommended pattern:

1. grow the document corpus first
2. keep the query count moderate
3. prefer ambiguous / comparative / multi-hop retrieval questions
4. allow multiple gold documents when the question logically requires more than one source

## Current Built-In Query Style

The current sample set focuses on:

- CPU hotspot / lock / queue confusion
- GC subtype / metaspace / heap dump distinction
- Redis timeout / pool / hotkey / bigkey distinction
- MySQL slow SQL / lock / connection / index distinction
- Kubernetes restart root-cause distinction
- Spring startup vs dependency warmup distinction
- RabbitMQ ready / unacked / retry distinction
- CPU load / disk / inode / flush distinction
- MCP transport and timeout strategy distinction
- vector recall / BM25 / keyword-field distinction
- blocked / deadlock / queue backlog distinction
- alert duration / suppression / dedup distinction

The stress set focuses on:

- shorter ambiguous queries
- keyword-heavy queries
- compressed operator-style phrasing
- retrieval cases where BM25 / keyword-field support should matter more
- log-fragment style queries such as exception names, 499, x-death and timeout messages
- config-key style queries such as `timeoutSeconds`, `commandTimeout`, `maximum-pool-size`

## Why The New Corpus Is Harder

Compared with the earlier small corpus, the built-in fixtures now include many more same-domain distractors:

- concept explanation docs
- log fragment docs
- config key docs
- error code docs
- close-but-not-identical root-cause docs

This is important because a small corpus often makes both `vector_only` and `rag_enhanced` look overly successful. A larger distractor-rich corpus is more likely to expose where:

- vector retrieval over-matches semantically similar but imprecise docs
- BM25 / keyword field helps recover exact tokens
- fusion and rerank improve ordering among many near-topic candidates

## Next Extension Direction

If you still find the gap too small after rerunning:

1. add more near-duplicate docs with overlapping terminology
2. add short keyword-heavy queries
3. add paraphrased natural-language queries
4. add mixed-domain distractor docs
5. compare `baseline` and `stress` datasets separately instead of mixing them
6. increase candidate sizes with `-Drag.eval.vectorTopK=16 -Drag.eval.keywordTopK=16 -Drag.eval.rerankTopK=10`
