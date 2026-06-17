# RAG Retrieval Evaluation Guide

## What Was Added

The test module now includes an offline retrieval evaluation skeleton:

- `RagRetrievalOfflineEvaluationTest`
- `RagRetrievalEvaluator`
- `RagEvaluationFixtureImportTest`
- sample dataset: `ai-agent-station-study-app/src/test/resources/evaluation/rag-retrieval-samples.json`
- stress dataset: `ai-agent-station-study-app/src/test/resources/evaluation/rag-retrieval-samples-stress.json`
- fixture docs: `ai-agent-station-study-app/src/test/resources/evaluation/docs/`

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
mvn -pl ai-agent-station-study-app -DskipTests=false -Dtest=RagEvaluationFixtureImportTest test
```

This imports a substantially expanded confusion-oriented evaluation corpus under:

- `ai-agent-station-study-app/src/test/resources/evaluation/docs/`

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
mvn -pl ai-agent-station-study-app -DskipTests=false -Dtest=RagRetrievalOfflineEvaluationTest test
```

Stress query set:

```powershell
mvn -pl ai-agent-station-study-app -DskipTests=false "-Drag.eval.sample=evaluation/rag-retrieval-samples-stress.json" "-Drag.eval.scenario=stress" -Dtest=RagRetrievalOfflineEvaluationTest test
```

Custom retrieval parameters:

```powershell
mvn -pl ai-agent-station-study-app -DskipTests=false "-Drag.eval.sample=evaluation/rag-retrieval-samples-stress.json" "-Drag.eval.scenario=stress" "-Drag.eval.vectorTopK=16" "-Drag.eval.keywordTopK=16" "-Drag.eval.rerankTopK=10" -Dtest=RagRetrievalOfflineEvaluationTest test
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
