package com.flocier.test.eval.baseline;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;

public final class EvalRegressionReportWriter {
    public Path write(EvalRegressionComparator.Report report, Path outputDir) throws IOException {
        Files.createDirectories(outputDir);
        StringBuilder builder = new StringBuilder();
        builder.append("# Regression Report\n\n");
        builder.append("- Generated: ").append(Instant.now()).append("\n");
        builder.append("- Regressions: ").append(report.count(EvalRegressionComparator.Severity.REGRESSION)).append("\n");
        builder.append("- Warnings: ").append(report.count(EvalRegressionComparator.Severity.WARNING)).append("\n");
        builder.append("- Info: ").append(report.count(EvalRegressionComparator.Severity.INFO)).append("\n\n");

        appendSection(builder, report, EvalRegressionComparator.Severity.REGRESSION, "Regressions");
        appendSection(builder, report, EvalRegressionComparator.Severity.WARNING, "Warnings");
        appendSection(builder, report, EvalRegressionComparator.Severity.INFO, "Info");

        Path target = outputDir.resolve("regression.md");
        Files.writeString(target, builder.toString());
        return target;
    }

    private void appendSection(
            StringBuilder builder,
            EvalRegressionComparator.Report report,
            EvalRegressionComparator.Severity severity,
            String title
    ) {
        var findings = report.findings().stream()
                .filter(finding -> finding.severity() == severity)
                .toList();
        if (findings.isEmpty()) {
            return;
        }
        builder.append("## ").append(title).append("\n\n");
        for (var finding : findings) {
            builder.append("- `").append(finding.caseId()).append("`: ")
                    .append(finding.message()).append("\n");
        }
        builder.append('\n');
    }
}
