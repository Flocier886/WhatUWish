package com.flocier.test.domain.rag.eval.external;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * MRAG 外部指标报告与 baseline。报告只包含公开指标和适配参数，不暴露向量库内部结构。
 */
public final class MragRecallReportWriter {

    public record Scenario(
            String name,
            String queriesResource,
            String qrelsResource,
            int vectorTopK,
            int keywordTopK,
            int rerankTopK,
            int minRecallGrade,
            String knowledgeTag
    ) {
    }

    private final ObjectMapper mapper = new ObjectMapper().enable(SerializationFeature.INDENT_OUTPUT);

    public Path writeReport(Scenario scenario, Map<String, MragRecallMetrics> stages, Path outputDir)
            throws IOException {
        Files.createDirectories(outputDir);
        Map<String, Object> root = root(scenario, stages, false);
        mapper.writeValue(outputDir.resolve("mrag-external-report.json").toFile(), root);

        StringBuilder markdown = new StringBuilder("# MRAG External Evaluation\n\n");
        markdown.append("- dataset: ").append(scenario.name()).append("\n");
        markdown.append("- queries: ").append(scenario.queriesResource()).append("\n");
        markdown.append("- qrels: ").append(scenario.qrelsResource()).append("\n");
        markdown.append("- knowledgeTag: ").append(scenario.knowledgeTag()).append("\n");
        markdown.append("- vectorTopK: ").append(scenario.vectorTopK()).append("\n");
        markdown.append("- keywordTopK: ").append(scenario.keywordTopK()).append("\n");
        markdown.append("- rerankTopK: ").append(scenario.rerankTopK()).append("\n");
        markdown.append("- minRecallGrade: ").append(scenario.minRecallGrade()).append("\n\n");
        for (Map.Entry<String, MragRecallMetrics> entry : stages.entrySet()) {
            markdown.append(MragRecallEvaluator.toMarkdown(entry.getKey(), entry.getValue())).append('\n');
        }
        Files.writeString(outputDir.resolve("mrag-external-report.md"), markdown.toString());
        return outputDir;
    }

    public Path writeBaseline(Scenario scenario, Map<String, MragRecallMetrics> stages, Path baselineDir)
            throws IOException {
        Files.createDirectories(baselineDir);
        Path target = baselineDir.resolve(fileName(scenario.name()));
        mapper.writeValue(target.toFile(), root(scenario, stages, true));
        return target;
    }

    public void assertNoRegression(
            Scenario scenario,
            Map<String, MragRecallMetrics> stages,
            Path baselineDir,
            double tolerance
    ) throws IOException {
        Path target = baselineDir.resolve(fileName(scenario.name()));
        if (!Files.exists(target)) {
            return;
        }
        Map<?, ?> baseline = mapper.readValue(target.toFile(), Map.class);
        Map<?, ?> previousStages = asMap(baseline.get("stages"));
        StringBuilder failures = new StringBuilder();
        for (Map.Entry<String, MragRecallMetrics> entry : stages.entrySet()) {
            Map<?, ?> previous = asMap(previousStages.get(entry.getKey()));
            MragRecallMetrics current = entry.getValue();
            check(entry.getKey(), "top1", previous.get("top1"), current.top1(), tolerance, failures);
            check(entry.getKey(), "top3", previous.get("top3"), current.top3(), tolerance, failures);
            check(entry.getKey(), "top5", previous.get("top5"), current.top5(), tolerance, failures);
            check(entry.getKey(), "top10", previous.get("top10"), current.top10(), tolerance, failures);
        }
        if (!failures.isEmpty()) {
            throw new AssertionError("MRAG 外部指标回归: " + failures);
        }
    }

    private Map<String, Object> root(
            Scenario scenario,
            Map<String, MragRecallMetrics> stages,
            boolean baseline
    ) {
        Map<String, Object> root = new LinkedHashMap<>();
        root.put("schemaVersion", 1);
        root.put("generatedAt", Instant.now().toString());
        root.put("dataset", scenario.name());
        root.put("queries", scenario.queriesResource());
        root.put("qrels", scenario.qrelsResource());
        Map<String, Object> parameters = new LinkedHashMap<>();
        parameters.put("vectorTopK", scenario.vectorTopK());
        parameters.put("keywordTopK", scenario.keywordTopK());
        parameters.put("rerankTopK", scenario.rerankTopK());
        parameters.put("minRecallGrade", scenario.minRecallGrade());
        parameters.put("knowledgeTag", scenario.knowledgeTag());
        root.put("parameters", parameters);
        root.put("stages", stages);
        if (baseline) {
            root.put("baselineTolerance", 0.05);
        }
        return root;
    }

    private void check(
            String stage,
            String metric,
            Object previousValue,
            double currentValue,
            double tolerance,
            StringBuilder failures
    ) {
        if (!(previousValue instanceof Number number)) {
            return;
        }
        if (number.doubleValue() - currentValue > tolerance) {
            if (failures.length() > 0) {
                failures.append("; ");
            }
            failures.append(stage).append('.').append(metric)
                    .append(' ').append(number.doubleValue()).append(" -> ").append(currentValue);
        }
    }

    private String fileName(String scenario) {
        return "mrag-" + scenario.replaceAll("[^a-zA-Z0-9._-]", "_") + "-baseline.json";
    }

    private Map<?, ?> asMap(Object value) {
        return value instanceof Map<?, ?> map ? map : Map.of();
    }
}
