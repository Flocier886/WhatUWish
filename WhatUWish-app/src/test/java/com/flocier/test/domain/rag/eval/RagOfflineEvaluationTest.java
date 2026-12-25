package com.flocier.test.domain.rag.eval;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.flocier.domain.agent.rag.retrieval.EnhancedRagRetriever;
import com.flocier.test.domain.rag.eval.external.MragQrelsDataset;
import com.flocier.test.domain.rag.eval.external.MragQrelsLoader;
import com.flocier.test.domain.rag.eval.external.MragRecallEvaluator;
import com.flocier.test.domain.rag.eval.external.MragRecallMetrics;
import com.flocier.test.domain.rag.eval.external.MragRecallReportWriter;
import lombok.extern.slf4j.Slf4j;
import org.junit.Assert;
import org.junit.Test;
import org.springframework.ai.document.Document;
import org.springframework.ai.vectorstore.SearchRequest;
import org.springframework.ai.vectorstore.VectorStore;
import org.springframework.ai.vectorstore.filter.Filter;
import org.springframework.core.io.ClassPathResource;
import org.springframework.util.StringUtils;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

/**
 * 第二层 nightly 使用的 RAG 离线评测：固定文档/查询/qrels，不启动 Spring 上下文、
 * 不调用任何真实 embedding、LLM 改写、ES 或 rerank 服务。
 *
 * <p>使用确定性的本地 TF-IDF 向量 + BM25 关键词 + 规则重排来驱动生产
 * {@link EnhancedRagRetriever} 的融合链，复用既有指标口径并与仓库中的现有 baseline
 * 做回归比较；报告写入 target/eval-reports，由 workflow 作为 artifact 保留。</p>
 */
@Slf4j
public class RagOfflineEvaluationTest {

    private static final String DOCS_RESOURCE_DIR = "evaluation/docs";
    private static final String KNOWLEDGE_TAG = "rag_eval_suite_v3";
    private static final String DEFAULT_LEGACY_SAMPLE = "evaluation/rag-retrieval-samples.json";
    private static final String DEFAULT_MRAG_QUERIES = "evaluation/external/mrag/queries.jsonl";
    private static final String DEFAULT_MRAG_QRELS = "evaluation/external/mrag/qrels.jsonl";
    private static final int VECTOR_TOP_K = 12;
    private static final int KEYWORD_TOP_K = 12;
    private static final int RERANK_TOP_K = 8;
    private static final double BASELINE_TOLERANCE = 0.05D;

    private static final Pattern FILTER_KNOWLEDGE_PATTERN =
            Pattern.compile("(?:knowledge|knowledge_tag)\\s*==\\s*['\"]([^'\"]+)['\"]");
    private static final Pattern ASCII_WORD_PATTERN = Pattern.compile("[a-z0-9_]+");
    private static final Pattern CJK_PATTERN = Pattern.compile("[\\u4e00-\\u9fff]+");

    private final ObjectMapper objectMapper = new ObjectMapper();

    @Test
    public void offlineLegacyRagEvaluationMatchesBaselineWithoutModelCalls() throws Exception {
        OfflineCorpus corpus = loadCorpus();
        List<RagRetrievalEvalSample> samples = objectMapper.readValue(
                new ClassPathResource(DEFAULT_LEGACY_SAMPLE).getInputStream(),
                new TypeReference<List<RagRetrievalEvalSample>>() {
                });
        Assert.assertEquals("固定 RAG 评测样本数不应被删减", 14, samples.size());
        assertGoldChunkIdsExist(corpus, samples);

        EnhancedRagRetriever enhancedRetriever = buildEnhancedRetriever(corpus);
        List<RagRetrievalEvalCaseResult> vectorOnlyResults = new ArrayList<>();
        List<RagRetrievalEvalCaseResult> enhancedResults = new ArrayList<>();

        for (RagRetrievalEvalSample sample : samples) {
            List<String> vectorRetrieved = normalizeChunkIds(searchVectorOnly(corpus, sample));
            vectorOnlyResults.add(RagRetrievalEvaluator.evaluateCase(sample, vectorRetrieved));

            List<String> enhancedRetrieved = normalizeChunkIds(searchEnhanced(enhancedRetriever, sample));
            enhancedResults.add(RagRetrievalEvaluator.evaluateCase(sample, enhancedRetrieved));
        }

        RagRetrievalMetrics vectorMetrics = RagRetrievalEvaluator.summarize(vectorOnlyResults);
        RagRetrievalMetrics enhancedMetrics = RagRetrievalEvaluator.summarize(enhancedResults);

        RagLegacyEvalReportWriter.Scenario scenario = new RagLegacyEvalReportWriter.Scenario(
                "baseline", DEFAULT_LEGACY_SAMPLE, VECTOR_TOP_K, KEYWORD_TOP_K, RERANK_TOP_K);
        RagLegacyEvalReportWriter reportWriter = new RagLegacyEvalReportWriter();
        reportWriter.writeReport(scenario, vectorMetrics, enhancedMetrics,
                Paths.get("target/eval-reports/rag-legacy-offline"));
        reportWriter.assertNoRegression(scenario, vectorMetrics, enhancedMetrics,
                Paths.get("src/test/resources/evaluation/baselines"), BASELINE_TOLERANCE);

        Assert.assertTrue("离线向量召回必须产生非空指标", vectorMetrics.getRecallAt5() > 0D);
        Assert.assertTrue("离线增强召回必须产生非空指标", enhancedMetrics.getRecallAt5() > 0D);
        log.info("\n{}", RagRetrievalEvaluator.toMarkdown("offline_vector_only", vectorMetrics, vectorOnlyResults));
        log.info("\n{}", RagRetrievalEvaluator.toMarkdown("offline_rag_enhanced", enhancedMetrics, enhancedResults));
    }

    @Test
    public void offlineMragQrelsEvaluationMatchesBaselineWithoutModelCalls() throws Exception {
        OfflineCorpus corpus = loadCorpus();
        Path queriesFile = classpathPath(DEFAULT_MRAG_QUERIES);
        Path qrelsFile = classpathPath(DEFAULT_MRAG_QRELS);
        MragQrelsDataset dataset = new MragQrelsLoader().load(queriesFile, qrelsFile);
        Assert.assertFalse("MRAG 固定数据不应为空", dataset.retrievalQueries().isEmpty());

        EnhancedRagRetriever enhancedRetriever = buildEnhancedRetriever(corpus);
        Map<String, List<String>> vectorOnlyRetrieved = new LinkedHashMap<>();
        Map<String, List<String>> enhancedRetrieved = new LinkedHashMap<>();

        for (var query : dataset.retrievalQueries()) {
            RagRetrievalEvalSample sample = RagRetrievalEvalSample.builder()
                    .queryId(query.queryId())
                    .query(query.question())
                    .goldChunkIds(List.of())
                    .knowledgeTag(KNOWLEDGE_TAG)
                    .category("offline-mrag")
                    .build();
            vectorOnlyRetrieved.put(query.queryId(), normalizeChunkIds(searchVectorOnly(corpus, sample)));
            enhancedRetrieved.put(query.queryId(), normalizeChunkIds(searchEnhanced(enhancedRetriever, sample)));
        }

        Map<String, MragRecallMetrics> stages = new LinkedHashMap<>();
        stages.put("vector_only", MragRecallEvaluator.evaluate(dataset, vectorOnlyRetrieved, 2));
        stages.put("rag_enhanced", MragRecallEvaluator.evaluate(dataset, enhancedRetrieved, 2));

        MragRecallReportWriter.Scenario scenario = new MragRecallReportWriter.Scenario(
                "mrag-external", DEFAULT_MRAG_QUERIES, DEFAULT_MRAG_QRELS,
                VECTOR_TOP_K, KEYWORD_TOP_K, RERANK_TOP_K, 2, KNOWLEDGE_TAG);
        MragRecallReportWriter writer = new MragRecallReportWriter();
        writer.writeReport(scenario, stages, Paths.get("target/eval-reports/mrag-external-offline"));
        writer.assertNoRegression(scenario, stages,
                Paths.get("src/test/resources/evaluation/baselines"), BASELINE_TOLERANCE);

        Assert.assertTrue("MRAG 离线评测必须覆盖固定查询",
                stages.values().stream().allMatch(metrics -> metrics.evaluatedQueries() > 0));
        for (Map.Entry<String, MragRecallMetrics> entry : stages.entrySet()) {
            log.info("\n{}", MragRecallEvaluator.toMarkdown("offline_" + entry.getKey(), entry.getValue()));
        }
    }

    private OfflineCorpus loadCorpus() throws Exception {
        Path docsDir = classpathPath(DOCS_RESOURCE_DIR);
        List<Path> files;
        try (Stream<Path> stream = Files.list(docsDir)) {
            files = stream.filter(Files::isRegularFile)
                    .sorted(Comparator.comparing(path -> path.getFileName().toString()))
                    .toList();
        }
        Assert.assertFalse("RAG 评测固定文档目录为空", files.isEmpty());

        List<Document> documents = new ArrayList<>();
        for (Path file : files) {
            String filename = file.getFileName().toString();
            Map<String, Object> metadata = new LinkedHashMap<>();
            metadata.put("source", filename);
            metadata.put("chunk_index", 0);
            metadata.put("knowledge", KNOWLEDGE_TAG);
            metadata.put("chunk_id", filename + "#0");
            documents.add(Document.builder()
                    .id(filename + "#0")
                    .text(Files.readString(file, StandardCharsets.UTF_8))
                    .metadata(metadata)
                    .build());
        }
        return new OfflineCorpus(documents);
    }

    private void assertGoldChunkIdsExist(OfflineCorpus corpus, List<RagRetrievalEvalSample> samples) {
        Set<String> availableKeys = corpus.availableKeys();
        for (RagRetrievalEvalSample sample : samples) {
            for (String goldChunkId : sample.getGoldChunkIds()) {
                Assert.assertTrue("评测样本引用了不存在的固定文档: " + goldChunkId,
                        availableKeys.contains(goldChunkId));
            }
        }
    }

    private EnhancedRagRetriever buildEnhancedRetriever(OfflineCorpus corpus) {
        return new EnhancedRagRetriever(
                corpus,
                SearchRequest.builder().topK(VECTOR_TOP_K).build(),
                corpus::keywordSearch,
                KEYWORD_TOP_K,
                (query, context) -> query,
                corpus::rerank,
                RERANK_TOP_K);
    }

    private List<Document> searchVectorOnly(OfflineCorpus corpus, RagRetrievalEvalSample sample) {
        SearchRequest.Builder builder = SearchRequest.builder()
                .query(sample.getQuery())
                .topK(VECTOR_TOP_K);
        if (StringUtils.hasText(sample.getKnowledgeTag())) {
            builder.filterExpression("knowledge == '" + sample.getKnowledgeTag() + "'");
        }
        return corpus.similaritySearch(builder.build());
    }

    private List<Document> searchEnhanced(EnhancedRagRetriever retriever, RagRetrievalEvalSample sample) {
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
        Map<String, Object> metadata = document.getMetadata();
        Object source = metadata.get("source");
        Object chunkIndex = metadata.get("chunk_index");
        if (source != null && chunkIndex != null) {
            return "source:" + String.valueOf(source).trim() + "#" + String.valueOf(chunkIndex).trim();
        }
        Object chunkId = metadata.get("chunk_id");
        return chunkId == null ? null : String.valueOf(chunkId).trim();
    }

    private Path classpathPath(String resource) throws Exception {
        return Paths.get(new ClassPathResource(resource).getURI());
    }

    /**
     * 确定性离线语料：TF-IDF 哈希特征向量召回 + BM25 关键词召回 + 规则重排。
     * 仅依赖固定文本，不读网络/不调用模型。
     */
    private static final class OfflineCorpus implements VectorStore {

        private final List<IndexedDocument> documents;
        private final Map<String, Integer> documentFrequency = new HashMap<>();
        private final Map<String, Double> idf = new HashMap<>();
        private final double averageLength;

        private OfflineCorpus(List<Document> sourceDocuments) {
            List<IndexedDocument> indexed = new ArrayList<>();
            for (Document document : sourceDocuments) {
                Map<String, Integer> termCounts = termCounts(tokenize(document.getText()));
                indexed.add(new IndexedDocument(document, termCounts,
                        termCounts.values().stream().mapToInt(Integer::intValue).sum(),
                        normalizeChunkKey(document)));
                for (String term : termCounts.keySet()) {
                    documentFrequency.merge(term, 1, Integer::sum);
                }
            }
            this.documents = List.copyOf(indexed);
            int total = Math.max(1, indexed.size());
            for (Map.Entry<String, Integer> entry : documentFrequency.entrySet()) {
                this.idf.put(entry.getKey(),
                        Math.log((total + 1.0D) / (entry.getValue() + 1.0D)) + 1.0D);
            }
            this.averageLength = indexed.stream()
                    .mapToInt(IndexedDocument::length)
                    .average()
                    .orElse(1.0D);
        }

        private Set<String> availableKeys() {
            Set<String> keys = new LinkedHashSet<>();
            for (IndexedDocument document : documents) {
                keys.add(document.key());
            }
            return keys;
        }

        @Override
        public void add(List<Document> documents) {
            throw new UnsupportedOperationException("offline evaluation corpus is read-only");
        }

        @Override
        public void delete(List<String> idList) {
            throw new UnsupportedOperationException("offline evaluation corpus is read-only");
        }

        @Override
        public void delete(Filter.Expression filterExpression) {
            throw new UnsupportedOperationException("offline evaluation corpus is read-only");
        }

        @Override
        public List<Document> similaritySearch(SearchRequest request) {
            String query = request == null || request.getQuery() == null ? "" : request.getQuery();
            int topK = request == null ? VECTOR_TOP_K : Math.max(1, request.getTopK());
            String requiredKnowledgeTag = extractKnowledgeTag(request == null ? null : request.getFilterExpression());
            Map<String, Double> queryVector = tfIdfVector(tokenize(query));
            double queryNorm = norm(queryVector);
            if (queryNorm == 0D) {
                queryNorm = 1D;
            }

            List<Scored> scored = new ArrayList<>();
            for (IndexedDocument document : documents) {
                if (requiredKnowledgeTag != null
                        && !requiredKnowledgeTag.equals(String.valueOf(
                        document.document().getMetadata().get("knowledge")))) {
                    continue;
                }
                double score = cosine(queryVector, queryNorm, document);
                scored.add(new Scored(document, score));
            }
            scored.sort(Comparator.comparingDouble(Scored::score).reversed()
                    .thenComparing(item -> item.document().source()));
            return scored.stream()
                    .limit(Math.min(topK, scored.size()))
                    .map(item -> item.document().document())
                    .toList();
        }

        private List<Document> keywordSearch(String query, int topK, Map<String, Object> context) {
            if (!StringUtils.hasText(query) || topK <= 0) {
                return List.of();
            }
            String knowledgeTag = context == null || context.get("qa_knowledge_tag") == null
                    ? null : String.valueOf(context.get("qa_knowledge_tag"));
            List<IndexedDocument> scope = documents.stream()
                    .filter(document -> !StringUtils.hasText(knowledgeTag)
                            || knowledgeTag.equals(String.valueOf(
                            document.document().getMetadata().get("knowledge"))))
                    .toList();
            return bm25(query, scope).stream()
                    .limit(Math.min(topK, scope.size()))
                    .map(item -> item.document().document())
                    .toList();
        }

        private List<EnhancedRagRetriever.ScoredDocument> rerank(
                String query, List<Document> candidates, Map<String, Object> context) {
            if (candidates == null || candidates.isEmpty()) {
                return List.of();
            }
            Map<String, IndexedDocument> byKey = new LinkedHashMap<>();
            for (IndexedDocument document : documents) {
                byKey.put(document.key(), document);
            }

            Map<String, Double> queryVector = tfIdfVector(tokenize(query));
            double queryNorm = norm(queryVector);
            if (queryNorm == 0D) {
                queryNorm = 1D;
            }

            Map<String, Double> bm25ByKey = new LinkedHashMap<>();
            for (Scored item : bm25(query, candidates.stream()
                    .map(document -> byKey.get(normalizeChunkKey(document)))
                    .filter(java.util.Objects::nonNull)
                    .toList())) {
                bm25ByKey.put(item.document().key(), item.score());
            }
            double maxBm25 = bm25ByKey.values().stream().mapToDouble(Double::doubleValue).max().orElse(0D);
            if (maxBm25 == 0D) {
                maxBm25 = 1D;
            }

            Map<String, Double> vectorByKey = new LinkedHashMap<>();
            for (Document candidate : candidates) {
                IndexedDocument indexed = byKey.get(normalizeChunkKey(candidate));
                if (indexed != null) {
                    vectorByKey.put(indexed.key(), cosine(queryVector, queryNorm, indexed));
                }
            }
            double maxVector = vectorByKey.values().stream().mapToDouble(Double::doubleValue).max().orElse(0D);
            if (maxVector == 0D) {
                maxVector = 1D;
            }

            List<EnhancedRagRetriever.ScoredDocument> result = new ArrayList<>();
            for (Document candidate : candidates) {
                String key = normalizeChunkKey(candidate);
                double score = 0.5D * bm25ByKey.getOrDefault(key, 0D) / maxBm25
                        + 0.5D * vectorByKey.getOrDefault(key, 0D) / maxVector;
                result.add(new EnhancedRagRetriever.ScoredDocument(candidate, score));
            }
            result.sort(Comparator.comparingDouble(EnhancedRagRetriever.ScoredDocument::getScore).reversed()
                    .thenComparing(item -> normalizeChunkKey(item.getDocument())));
            return result;
        }

        private List<Scored> bm25(String query, List<IndexedDocument> scope) {
            List<String> queryTerms = tokenize(query).stream().distinct().toList();
            List<Scored> scored = new ArrayList<>();
            for (IndexedDocument document : scope) {
                double score = 0D;
                for (String term : queryTerms) {
                    int frequency = document.termCounts().getOrDefault(term, 0);
                    if (frequency == 0) {
                        continue;
                    }
                    double termIdf = idf.getOrDefault(term, 0D);
                    double lengthRatio = averageLength == 0D ? 0D : document.length() / averageLength;
                    score += termIdf * (frequency * 2.5D)
                            / (frequency + 1.5D * (0.25D + 0.75D * lengthRatio));
                }
                scored.add(new Scored(document, score));
            }
            scored.sort(Comparator.comparingDouble(Scored::score).reversed()
                    .thenComparing(item -> item.document().source()));
            return scored;
        }

        private Map<String, Double> tfIdfVector(List<String> tokens) {
            Map<String, Integer> counts = termCounts(tokens);
            int length = Math.max(1, tokens.size());
            Map<String, Double> vector = new LinkedHashMap<>();
            counts.forEach((term, count) -> {
                double value = (count / (double) length) * idf.getOrDefault(term, 0D);
                if (value != 0D) {
                    vector.put(term, value);
                }
            });
            return vector;
        }

        private double cosine(Map<String, Double> queryVector, double queryNorm, IndexedDocument document) {
            double docNorm = document.docNorm(idf);
            if (docNorm == 0D) {
                docNorm = 1D;
            }
            double dot = 0D;
            for (Map.Entry<String, Double> entry : queryVector.entrySet()) {
                Integer count = document.termCounts().get(entry.getKey());
                if (count == null || count == 0) {
                    continue;
                }
                double docValue = (count / (double) Math.max(1, document.length()))
                        * idf.getOrDefault(entry.getKey(), 0D);
                dot += entry.getValue() * docValue;
            }
            return dot / (queryNorm * docNorm);
        }

        private static double norm(Map<String, Double> vector) {
            double sum = 0D;
            for (double value : vector.values()) {
                sum += value * value;
            }
            return Math.sqrt(sum);
        }

        private static Map<String, Integer> termCounts(List<String> tokens) {
            Map<String, Integer> counts = new LinkedHashMap<>();
            for (String token : tokens) {
                counts.merge(token, 1, Integer::sum);
            }
            return counts;
        }

        private static List<String> tokenize(String text) {
            List<String> tokens = new ArrayList<>();
            if (text == null || text.isEmpty()) {
                return tokens;
            }
            String lower = text.toLowerCase(Locale.ROOT);
            Matcher words = ASCII_WORD_PATTERN.matcher(lower);
            while (words.find()) {
                String word = words.group();
                if (word.length() >= 2 || word.chars().allMatch(Character::isDigit)) {
                    tokens.add("w:" + word);
                }
            }
            Matcher cjk = CJK_PATTERN.matcher(lower);
            while (cjk.find()) {
                String sequence = cjk.group();
                if (sequence.length() == 1) {
                    tokens.add("c:" + sequence);
                } else {
                    for (int i = 0; i < sequence.length() - 1; i++) {
                        tokens.add("c:" + sequence.substring(i, i + 2));
                    }
                }
            }
            return tokens;
        }

        private static String extractKnowledgeTag(Filter.Expression expression) {
            if (expression == null) {
                return null;
            }
            Matcher matcher = FILTER_KNOWLEDGE_PATTERN.matcher(expression.toString());
            return matcher.find() ? matcher.group(1) : null;
        }

        private static String normalizeChunkKey(Document document) {
            if (document == null || document.getMetadata() == null) {
                return "";
            }
            Map<String, Object> metadata = document.getMetadata();
            Object source = metadata.get("source");
            Object chunkIndex = metadata.get("chunk_index");
            if (source != null && chunkIndex != null) {
                return "source:" + String.valueOf(source).trim() + "#" + String.valueOf(chunkIndex).trim();
            }
            Object chunkId = metadata.get("chunk_id");
            return chunkId == null ? String.valueOf(document.getId()) : String.valueOf(chunkId).trim();
        }

        private record IndexedDocument(Document document,
                                       Map<String, Integer> termCounts,
                                       int length,
                                       String key) {
            private String source() {
                Object source = document.getMetadata().get("source");
                return source == null ? key : String.valueOf(source);
            }

            private double docNorm(Map<String, Double> idfMap) {
                double sum = 0D;
                for (Map.Entry<String, Integer> entry : termCounts.entrySet()) {
                    double value = (entry.getValue() / (double) Math.max(1, length))
                            * idfMap.getOrDefault(entry.getKey(), 0D);
                    sum += value * value;
                }
                return Math.sqrt(sum);
            }
        }
    }

    private record Scored(OfflineCorpus.IndexedDocument document, double score) {
    }
}
