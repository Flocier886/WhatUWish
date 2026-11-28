package com.flocier.test.domain.rag.eval.external;

import com.flocier.domain.agent.service.armory.support.RagAdvanceAdvisorBeansProvider;
import com.flocier.domain.agent.service.rag.retrieval.EnhancedRagRetriever;
import com.flocier.test.domain.rag.eval.RagRetrievalEvalSample;
import lombok.extern.slf4j.Slf4j;
import org.junit.Assume;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.springframework.ai.document.Document;
import org.springframework.ai.vectorstore.SearchRequest;
import org.springframework.ai.vectorstore.VectorStore;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.io.ClassPathResource;
import org.springframework.test.context.junit4.SpringRunner;
import org.springframework.util.StringUtils;

import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * 用 MRAG 的 queries.jsonl / qrels.jsonl 口径评测旧 RAG。
 *
 * <p>这是外部资产适配层，不是 master MRAG 的复刻：数据格式和 recall 口径来自
 * master，检索实现仍然是本项目的旧 RAG。</p>
 */
@Slf4j
@RunWith(SpringRunner.class)
@SpringBootTest
public class MragQrelsOfflineEvaluationTest {

    private static final String DEFAULT_QUERIES = "evaluation/external/mrag/queries.jsonl";
    private static final String DEFAULT_QRELS = "evaluation/external/mrag/qrels.jsonl";
    private static final String DEFAULT_DATASET = "mrag-external";
    private static final String DEFAULT_KNOWLEDGE_TAG = "rag_eval_suite_v3";

    @Autowired
    @Qualifier("vectorStore")
    private VectorStore vectorStore;

    @Autowired
    private RagAdvanceAdvisorBeansProvider ragAdvanceAdvisorBeansProvider;

    @Test
    public void test_evaluateLegacyRagWithMragQrels() throws Exception {
        EvaluationConfig config = buildConfig();
        Path queriesFile = classpathPath(config.queriesResource());
        Path qrelsFile = classpathPath(config.qrelsResource());
        MragQrelsDataset dataset = new MragQrelsLoader().load(queriesFile, qrelsFile);
        Assume.assumeFalse("MRAG 数据没有 requires_retrieval=true 的 query", dataset.retrievalQueries().isEmpty());

        Set<String> stagesToRun = Arrays.stream(System.getProperty("mrag.eval.stages", "vector_only,rag_enhanced")
                        .split(","))
                .map(String::trim)
                .filter(stage -> !stage.isBlank())
                .collect(Collectors.toCollection(LinkedHashSet::new));
        EnhancedRagRetriever enhancedRetriever = stagesToRun.contains("rag_enhanced")
                ? buildEnhancedRetriever(config)
                : null;
        Map<String, List<String>> vectorOnlyRetrieved = new LinkedHashMap<>();
        Map<String, List<String>> enhancedRetrieved = new LinkedHashMap<>();

        for (MragQuery query : dataset.retrievalQueries()) {
            RagRetrievalEvalSample sample = RagRetrievalEvalSample.builder()
                    .queryId(query.queryId())
                    .query(query.question())
                    .goldChunkIds(List.of())
                    .knowledgeTag(config.knowledgeTag())
                    .category("mrag-external")
                    .build();
            if (stagesToRun.contains("vector_only")) {
                vectorOnlyRetrieved.put(query.queryId(), normalizeChunkIds(searchVectorOnly(sample, config)));
            }
            if (enhancedRetriever != null) {
                enhancedRetrieved.put(query.queryId(),
                        normalizeChunkIds(searchWithEnhancedRetriever(sample, enhancedRetriever)));
            }
        }

        Map<String, MragRecallMetrics> stages = new LinkedHashMap<>();
        if (stagesToRun.contains("vector_only")) {
            stages.put("vector_only",
                    MragRecallEvaluator.evaluate(dataset, vectorOnlyRetrieved, config.minRecallGrade()));
        }
        if (stagesToRun.contains("rag_enhanced")) {
            stages.put("rag_enhanced",
                    MragRecallEvaluator.evaluate(dataset, enhancedRetrieved, config.minRecallGrade()));
        }

        MragRecallReportWriter.Scenario scenario = new MragRecallReportWriter.Scenario(
                config.dataset(),
                config.queriesResource(),
                config.qrelsResource(),
                config.vectorTopK(),
                config.keywordTopK(),
                config.rerankTopK(),
                config.minRecallGrade(),
                config.knowledgeTag()
        );
        MragRecallReportWriter writer = new MragRecallReportWriter();
        writer.writeReport(scenario, stages, Paths.get("target/eval-reports/mrag-external"));

        Path baselineDir = Paths.get("src/test/resources/evaluation/baselines");
        if (Boolean.getBoolean("mrag.eval.writeBaseline")) {
            writer.writeBaseline(scenario, stages, baselineDir);
        }
        if (Boolean.getBoolean("mrag.eval.assertBaseline")) {
            writer.assertNoRegression(
                    scenario,
                    stages,
                    baselineDir,
                    Double.parseDouble(System.getProperty("mrag.eval.baselineTolerance", "0.05"))
            );
        }

        for (Map.Entry<String, MragRecallMetrics> entry : stages.entrySet()) {
            log.info("\n{}", MragRecallEvaluator.toMarkdown(entry.getKey(), entry.getValue()));
        }
    }

    private EvaluationConfig buildConfig() {
        return new EvaluationConfig(
                System.getProperty("mrag.eval.dataset", DEFAULT_DATASET),
                System.getProperty("mrag.eval.queries", DEFAULT_QUERIES),
                System.getProperty("mrag.eval.qrels", DEFAULT_QRELS),
                Integer.getInteger("mrag.eval.vectorTopK", 12),
                Integer.getInteger("mrag.eval.keywordTopK", 12),
                Integer.getInteger("mrag.eval.rerankTopK", 8),
                Integer.getInteger("mrag.eval.minRecallGrade", 2),
                System.getProperty("mrag.eval.knowledgeTag", DEFAULT_KNOWLEDGE_TAG)
        );
    }

    private Path classpathPath(String resource) throws Exception {
        ClassPathResource classPathResource = new ClassPathResource(resource);
        Assume.assumeTrue("MRAG 资源不存在: " + resource, classPathResource.exists());
        return Paths.get(classPathResource.getURI());
    }

    private EnhancedRagRetriever buildEnhancedRetriever(EvaluationConfig config) {
        return new EnhancedRagRetriever(
                vectorStore,
                SearchRequest.builder().topK(config.vectorTopK()).build(),
                ragAdvanceAdvisorBeansProvider.getKeywordRetriever("EsBm25KeywordRetriever"),
                config.keywordTopK(),
                ragAdvanceAdvisorBeansProvider.getQueryRewriter("OpenAiQueryRewriter"),
                ragAdvanceAdvisorBeansProvider.getReranker("BgeRerankerV2M3Client"),
                config.rerankTopK());
    }

    private List<Document> searchVectorOnly(RagRetrievalEvalSample sample, EvaluationConfig config) {
        SearchRequest.Builder requestBuilder = SearchRequest.builder()
                .query(sample.getQuery())
                .topK(config.vectorTopK());
        if (StringUtils.hasText(sample.getKnowledgeTag())) {
            requestBuilder.filterExpression("knowledge == '" + sample.getKnowledgeTag() + "'");
        }
        return vectorStore.similaritySearch(requestBuilder.build());
    }

    private List<Document> searchWithEnhancedRetriever(RagRetrievalEvalSample sample, EnhancedRagRetriever retriever) {
        Map<String, Object> context = new HashMap<>();
        if (StringUtils.hasText(sample.getKnowledgeTag())) {
            context.put("qa_knowledge_tag", sample.getKnowledgeTag());
            context.put("qa_filter_expression", "knowledge == '" + sample.getKnowledgeTag() + "'");
        }
        return retriever.retrieve(sample.getQuery(), sample.getKnowledgeTag(), context).getFinalDocuments();
    }

    private List<String> normalizeChunkIds(List<Document> documents) {
        Set<String> ids = new LinkedHashSet<>();
        for (Document document : documents) {
            String normalized = normalizeChunkId(document);
            if (StringUtils.hasText(normalized)) {
                ids.add(normalized);
            }
        }
        return new ArrayList<>(ids);
    }

    private String normalizeChunkId(Document document) {
        if (document == null || document.getMetadata() == null) {
            return null;
        }
        Object source = document.getMetadata().get("source");
        Object parentDocumentId = document.getMetadata().get("parent_document_id");
        Object chunkIndex = document.getMetadata().get("chunk_index");

        if (source != null && chunkIndex != null) {
            return "source:" + String.valueOf(source).trim() + "#" + String.valueOf(chunkIndex).trim();
        }
        if (parentDocumentId != null && chunkIndex != null) {
            return String.valueOf(parentDocumentId).trim() + "#" + String.valueOf(chunkIndex).trim();
        }
        Object docId = document.getMetadata().get("doc_id");
        if (docId != null && chunkIndex != null) {
            return String.valueOf(docId).trim() + "#" + String.valueOf(chunkIndex).trim();
        }
        Object chunkId = document.getMetadata().get("chunk_id");
        if (chunkId != null) {
            return String.valueOf(chunkId).trim();
        }
        return source == null ? null : "source:" + String.valueOf(source).trim();
    }

    private record EvaluationConfig(
            String dataset,
            String queriesResource,
            String qrelsResource,
            int vectorTopK,
            int keywordTopK,
            int rerankTopK,
            int minRecallGrade,
            String knowledgeTag
    ) {
    }
}
