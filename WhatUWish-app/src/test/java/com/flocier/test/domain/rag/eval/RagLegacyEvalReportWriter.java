package com.flocier.test.domain.rag.eval;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 旧 RAG 离线指标的报告与 baseline 工具。它只保存公开指标，不依赖向量库内部结构。
 */
public final class RagLegacyEvalReportWriter {
    public record Scenario(
            String name,
            String sampleResource,
            int vectorTopK,
            int keywordTopK,
            int rerankTopK
    ) {
    }

    private final ObjectMapper mapper = new ObjectMapper().enable(SerializationFeature.INDENT_OUTPUT);

    public Path writeReport(
            Scenario scenario,
            RagRetrievalMetrics vectorOnly,
            RagRetrievalMetrics enhanced,
            Path outputDir
    ) throws IOException {
        Files.createDirectories(outputDir);
        Map<String, Object> root = new LinkedHashMap<>();
        root.put("generatedAt", Instant.now().toString());
        root.put("scenario", scenario.name());
        root.put("sampleResource", scenario.sampleResource());
        root.put("parameters", parameters(scenario));
        root.put("vectorOnly", vectorOnly);
        root.put("ragEnhanced", enhanced);
        mapper.writeValue(outputDir.resolve("rag-legacy-report.json").toFile(), root);
        Files.writeString(outputDir.resolve("rag-legacy-report.md"),
                "# RAG Legacy Evaluation\n\n"
                        + "- scenario: " + scenario.name() + "\n"
                        + "- sample: " + scenario.sampleResource() + "\n"
                        + "- vectorTopK: " + scenario.vectorTopK() + "\n"
                        + "- keywordTopK: " + scenario.keywordTopK() + "\n"
                        + "- rerankTopK: " + scenario.rerankTopK() + "\n\n"
                        + RagRetrievalEvaluator.toMarkdown(scenario.name() + "_vector_only", vectorOnly, List.of())
                        + "\n"
                        + RagRetrievalEvaluator.toMarkdown(scenario.name() + "_rag_enhanced", enhanced, List.of()));
        return outputDir;
    }

    public Path writeBaseline(
            Scenario scenario,
            RagRetrievalMetrics vectorOnly,
            RagRetrievalMetrics enhanced,
            Path baselineDir
    ) throws IOException {
        Files.createDirectories(baselineDir);
        Map<String, Object> root = baselineRoot(scenario, vectorOnly, enhanced);
        Path target = baselineDir.resolve(fileName(scenario.name()));
        mapper.writeValue(target.toFile(), root);
        return target;
    }

    public void assertNoRegression(
            Scenario scenario,
            RagRetrievalMetrics vectorOnly,
            RagRetrievalMetrics enhanced,
            Path baselineDir,
            double tolerance
    ) throws IOException {
        Path target = baselineDir.resolve(fileName(scenario.name()));
        if (!Files.exists(target)) {
            return;
        }
        Map<?, ?> baseline = mapper.readValue(target.toFile(), Map.class);
        Map<?, ?> previousVector = asMap(baseline.get("vectorOnly"));
        Map<?, ?> previousEnhanced = asMap(baseline.get("ragEnhanced"));
        StringBuilder failures = new StringBuilder();
        compare("vectorOnly", previousVector, vectorOnly, tolerance, failures);
        compare("ragEnhanced", previousEnhanced, enhanced, tolerance, failures);
        if (!failures.isEmpty()) {
            throw new AssertionError("旧 RAG 指标回归: " + failures);
        }
    }

    private void compare(
            String label,
            Map<?, ?> previous,
            RagRetrievalMetrics current,
            double tolerance,
            StringBuilder failures
    ) {
        check(label, "hitAt1", previous.get("hitAt1"), current.getHitAt1(), tolerance, failures);
        check(label, "hitAt3", previous.get("hitAt3"), current.getHitAt3(), tolerance, failures);
        check(label, "hitAt5", previous.get("hitAt5"), current.getHitAt5(), tolerance, failures);
        check(label, "recallAt3", previous.get("recallAt3"), current.getRecallAt3(), tolerance, failures);
        check(label, "recallAt5", previous.get("recallAt5"), current.getRecallAt5(), tolerance, failures);
        check(label, "precisionAt3", previous.get("precisionAt3"), current.getPrecisionAt3(), tolerance, failures);
        check(label, "precisionAt5", previous.get("precisionAt5"), current.getPrecisionAt5(), tolerance, failures);
        check(label, "mrr", previous.get("mrr"), current.getMrr(), tolerance, failures);
    }

    private void check(
            String label,
            String metric,
            Object previousValue,
            double currentValue,
            double tolerance,
            StringBuilder failures
    ) {
        if (!(previousValue instanceof Number number)) {
            return;
        }
        double previous = number.doubleValue();
        if (previous - currentValue > tolerance) {
            if (failures.length() > 0) {
                failures.append("; ");
            }
            failures.append(label).append('.').append(metric)
                    .append(' ').append(previous).append(" -> ").append(currentValue);
        }
    }

    private Map<String, Object> baselineRoot(
            Scenario scenario,
            RagRetrievalMetrics vectorOnly,
            RagRetrievalMetrics enhanced
    ) {
        Map<String, Object> root = new LinkedHashMap<>();
        root.put("schemaVersion", 1);
        root.put("generatedAt", Instant.now().toString());
        root.put("scenario", scenario.name());
        root.put("sampleResource", scenario.sampleResource());
        root.put("parameters", parameters(scenario));
        root.put("vectorOnly", vectorOnly);
        root.put("ragEnhanced", enhanced);
        return root;
    }

    private Map<String, Object> parameters(Scenario scenario) {
        Map<String, Object> parameters = new LinkedHashMap<>();
        parameters.put("vectorTopK", scenario.vectorTopK());
        parameters.put("keywordTopK", scenario.keywordTopK());
        parameters.put("rerankTopK", scenario.rerankTopK());
        return parameters;
    }

    private String fileName(String scenario) {
        return "rag-legacy-" + scenario.replaceAll("[^a-zA-Z0-9._-]", "_") + ".json";
    }

    private Map<?, ?> asMap(Object value) {
        return value instanceof Map<?, ?> map ? map : Map.of();
    }
}
