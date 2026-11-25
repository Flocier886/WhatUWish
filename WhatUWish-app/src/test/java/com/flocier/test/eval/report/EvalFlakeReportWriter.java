package com.flocier.test.eval.report;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;

public final class EvalFlakeReportWriter {
    private final ObjectMapper mapper;

    public EvalFlakeReportWriter() {
        this(new ObjectMapper().enable(SerializationFeature.INDENT_OUTPUT));
    }

    public EvalFlakeReportWriter(ObjectMapper mapper) {
        this.mapper = mapper;
    }

    public Path write(EvalFlakeAnalyzer.Report report, Path outputDir) throws IOException {
        Files.createDirectories(outputDir);
        Map<String, Object> root = new LinkedHashMap<>();
        root.put("generatedAt", Instant.now().toString());
        Map<String, Object> summary = new LinkedHashMap<>();
        summary.put("cases", report.cases().size());
        summary.put("totalAttempts", report.totalAttempts());
        summary.put("flakyCases", report.flakyCases());
        root.put("summary", summary);
        root.put("cases", report.cases());
        mapper.writerWithDefaultPrettyPrinter().writeValue(outputDir.resolve("flake.json").toFile(), root);
        Files.writeString(outputDir.resolve("flake.md"), markdown(report));
        return outputDir;
    }

    private String markdown(EvalFlakeAnalyzer.Report report) {
        StringBuilder builder = new StringBuilder();
        builder.append("# Evaluation Flake Report\n\n");
        builder.append("- Generated: ").append(Instant.now()).append("\n");
        builder.append("- Cases: ").append(report.cases().size()).append("\n");
        builder.append("- Attempts: ").append(report.totalAttempts()).append("\n");
        builder.append("- Flaky cases: ").append(report.flakyCases()).append("\n\n");
        builder.append("| Case | Lifecycle | Attempts | Passed | Failed | Expected Fail | Blocked | Errors | Pass Rate | Flaky | Outcomes |\n");
        builder.append("|---|---|---:|---:|---:|---:|---:|---:|---:|---|---|\n");
        for (EvalFlakeAnalyzer.CaseFlake item : report.cases()) {
            builder.append("| ").append(item.caseId())
                    .append(" | ").append(item.lifecycle())
                    .append(" | ").append(item.attempts())
                    .append(" | ").append(item.passed())
                    .append(" | ").append(item.failed())
                    .append(" | ").append(item.expectedFail())
                    .append(" | ").append(item.blocked())
                    .append(" | ").append(item.errors())
                    .append(" | ").append(String.format(java.util.Locale.ROOT, "%.2f", item.passRate()))
                    .append(" | ").append(item.flaky())
                    .append(" | ").append(String.join(", ", item.outcomes()))
                    .append(" |\n");
        }
        return builder.toString();
    }
}
