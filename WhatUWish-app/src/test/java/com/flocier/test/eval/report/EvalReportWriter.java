package com.flocier.test.eval.report;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.flocier.test.eval.model.EvalAssertionResult;
import com.flocier.test.eval.model.EvalRunResult;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

public final class EvalReportWriter {
    private final ObjectMapper mapper;

    public EvalReportWriter() {
        this(new ObjectMapper().enable(SerializationFeature.INDENT_OUTPUT));
    }

    public EvalReportWriter(ObjectMapper mapper) {
        this.mapper = mapper;
    }

    public Path write(List<EvalRunResult> results, Path outputDir) throws IOException {
        Files.createDirectories(outputDir);
        Path tracesDir = outputDir.resolve("traces");
        Files.createDirectories(tracesDir);

        for (EvalRunResult result : results) {
            if (result.trace() != null) {
                mapper.writerWithDefaultPrettyPrinter()
                        .writeValue(tracesDir.resolve(safeName(result.caseId()) + ".json").toFile(), result.trace());
            }
        }

        Map<String, Object> root = new LinkedHashMap<>();
        root.put("generatedAt", Instant.now().toString());
        root.put("summary", summary(results));
        root.put("results", results.stream().map(this::toSummary).toList());
        mapper.writerWithDefaultPrettyPrinter().writeValue(outputDir.resolve("results.json").toFile(), root);

        Files.writeString(outputDir.resolve("report.md"), markdown(results));
        return outputDir;
    }

    private Map<String, Object> summary(List<EvalRunResult> results) {
        Map<EvalRunResult.Outcome, Integer> outcomeCounts = new EnumMap<>(EvalRunResult.Outcome.class);
        for (EvalRunResult result : results) {
            outcomeCounts.merge(result.outcome(), 1, Integer::sum);
        }
        Map<String, Object> summary = new LinkedHashMap<>();
        summary.put("total", results.size());
        for (EvalRunResult.Outcome outcome : EvalRunResult.Outcome.values()) {
            summary.put(outcome.name().toLowerCase(), outcomeCounts.getOrDefault(outcome, 0));
        }
        summary.put("hardContractViolations", results.stream().filter(EvalRunResult::hasFailedAssertion).count());
        summary.put("durationMs", results.stream()
                .mapToLong(result -> Math.max(0L, result.finishedAt() - result.startedAt()))
                .sum());
        return summary;
    }

    private Map<String, Object> toSummary(EvalRunResult result) {
        Map<String, Object> map = new LinkedHashMap<>();
        map.put("caseId", result.caseId());
        map.put("suite", result.suite());
        map.put("capability", result.capability());
        map.put("priority", result.priority());
        map.put("lifecycle", result.lifecycle());
        map.put("outcome", result.outcome());
        map.put("qualityScore", result.qualityScore());
        map.put("qualityEvidence", result.qualityEvidence());
        map.put("qualityRationale", result.qualityRationale());
        map.put("assertions", result.assertions());
        map.put("failureCategory", result.failureCategory());
        map.put("failureReason", result.failureReason());
        map.put("environmentFingerprint", result.environmentFingerprint());
        map.put("gitSha", result.gitSha());
        map.put("model", result.model());
        map.put("promptVersion", result.promptVersion());
        map.put("suiteVersion", result.suiteVersion());
        map.put("startedAt", result.startedAt());
        map.put("finishedAt", result.finishedAt());
        map.put("durationMs", Math.max(0L, result.finishedAt() - result.startedAt()));
        map.put("environmentChecks", result.environmentChecks());
        map.put("environmentReason", result.environmentReason());
        map.put("provenance", result.provenance());
        map.put("traceRef", result.trace() == null ? null : "traces/" + safeName(result.caseId()) + ".json");
        return map;
    }

    private String markdown(List<EvalRunResult> results) {
        StringBuilder builder = new StringBuilder();
        builder.append("# Agent Evaluation Report\n\n");
        builder.append("- Generated: ").append(Instant.now()).append("\n");
        builder.append("- Cases: ").append(results.size()).append("\n");
        builder.append("- Duration: ").append(results.stream()
                .mapToLong(result -> Math.max(0L, result.finishedAt() - result.startedAt()))
                .sum()).append(" ms\n\n");

        builder.append("## Summary\n\n");
        builder.append("| Outcome | Count |\n|---|---:|\n");
        for (EvalRunResult.Outcome outcome : EvalRunResult.Outcome.values()) {
            long count = results.stream().filter(result -> result.outcome() == outcome).count();
            builder.append("| ").append(outcome).append(" | ").append(count).append(" |\n");
        }
        builder.append('\n');

        builder.append("## Capability\n\n");
        builder.append("| Capability | Total | Passed | Failed | Expected Fail | Blocked | Planned |\n");
        builder.append("|---|---:|---:|---:|---:|---:|---:|\n");
        Map<String, List<EvalRunResult>> byCapability = new LinkedHashMap<>();
        for (EvalRunResult result : results) {
            byCapability.computeIfAbsent(result.capability(), key -> new ArrayList<>()).add(result);
        }
        for (Map.Entry<String, List<EvalRunResult>> entry : byCapability.entrySet()) {
            List<EvalRunResult> cases = entry.getValue();
            builder.append("| ").append(entry.getKey())
                    .append(" | ").append(cases.size())
                    .append(" | ").append(count(cases, EvalRunResult.Outcome.PASSED))
                    .append(" | ").append(count(cases, EvalRunResult.Outcome.FAILED))
                    .append(" | ").append(count(cases, EvalRunResult.Outcome.EXPECTED_FAIL))
                    .append(" | ").append(count(cases, EvalRunResult.Outcome.BLOCKED))
                    .append(" | ").append(count(cases, EvalRunResult.Outcome.PLANNED))
                    .append(" |\n");
        }
        builder.append('\n');

        builder.append("## Environment\n\n");
        builder.append("| Case | Environment | Detail |\n");
        builder.append("|---|---|---|\n");
        for (EvalRunResult result : results) {
            String status = result.environmentChecks().stream()
                    .anyMatch(check -> check.status() == com.flocier.test.eval.model.EvalEnvironmentCheck.Status.FAILED)
                    ? "FAILED"
                    : result.environmentChecks().isEmpty() ? "NOT_PROBED" : "PASSED";
            String detail = result.environmentReason() != null
                    ? result.environmentReason()
                    : result.environmentChecks().stream()
                    .map(check -> check.name() + "=" + check.status())
                    .reduce((left, right) -> left + ", " + right)
                    .orElse("-");
            builder.append("| ").append(result.caseId())
                    .append(" | ").append(status)
                    .append(" | ").append(safeCell(detail))
                    .append(" |\n");
        }
        builder.append('\n');

        builder.append("## Cases\n\n");
        builder.append("| Case | Suite | Capability | Outcome | Quality | Source |\n");
        builder.append("|---|---|---|---|---:|---|\n");
        for (EvalRunResult result : results) {
            builder.append("| ").append(result.caseId())
                    .append(" | ").append(result.suite())
                    .append(" | ").append(result.capability())
                    .append(" | ").append(result.outcome())
                    .append(" | ").append(result.qualityScore() == null ? "-" : result.qualityScore())
                    .append(" | ").append(result.provenance() == null ? "local" : safeCell(result.provenance().source()))
                    .append(" |\n");
        }
        builder.append('\n');

        appendProvenance(builder, results);

        builder.append("## Quality\n\n");
        builder.append("| Case | Score | Evidence |\n");
        builder.append("|---|---:|---|\n");
        for (EvalRunResult result : results) {
            if (result.qualityScore() == null && result.qualityEvidence().isEmpty()) {
                continue;
            }
            builder.append("| ").append(result.caseId())
                    .append(" | ").append(result.qualityScore() == null ? "-" : result.qualityScore())
                    .append(" | ").append(safeCell(String.join("; ", result.qualityEvidence())))
                    .append(" |\n");
        }
        builder.append('\n');

        appendSection(builder, results, "Failures", Set.of(EvalRunResult.Outcome.FAILED, EvalRunResult.Outcome.ERROR));
        appendSection(builder, results, "Expected Failures", Set.of(EvalRunResult.Outcome.EXPECTED_FAIL));
        appendSection(builder, results, "Blocked", Set.of(EvalRunResult.Outcome.BLOCKED));
        appendSection(builder, results, "Planned", Set.of(EvalRunResult.Outcome.PLANNED));

        return builder.toString();
    }

    private void appendProvenance(StringBuilder builder, List<EvalRunResult> results) {
        List<EvalRunResult> external = results.stream()
                .filter(result -> result.provenance() != null)
                .toList();
        if (external.isEmpty()) {
            return;
        }
        builder.append("## External Assets\n\n");
        builder.append("| Case | Source | License | Upstream ID | Adaptation |\n");
        builder.append("|---|---|---|---|---|\n");
        for (EvalRunResult result : external) {
            var provenance = result.provenance();
            builder.append("| ").append(result.caseId())
                    .append(" | ").append(safeCell(provenance.source()))
                    .append(" | ").append(safeCell(provenance.license()))
                    .append(" | ").append(safeCell(provenance.upstreamId()))
                    .append(" | ").append(safeCell(provenance.adaptation()))
                    .append(" |\n");
        }
        builder.append('\n');
    }

    private void appendSection(
            StringBuilder builder,
            List<EvalRunResult> results,
            String title,
            Set<EvalRunResult.Outcome> outcomes
    ) {
        List<EvalRunResult> selected = results.stream().filter(result -> outcomes.contains(result.outcome())).toList();
        if (selected.isEmpty()) {
            return;
        }
        builder.append("## ").append(title).append("\n\n");
        for (EvalRunResult result : selected) {
            builder.append("### ").append(result.caseId()).append("\n\n");
            builder.append("- suite: `").append(result.suite()).append("`\n");
            builder.append("- capability: `").append(result.capability()).append("`\n");
            builder.append("- outcome: `").append(result.outcome()).append("`\n");
            if (result.failureCategory() != null) {
                builder.append("- failureCategory: `").append(result.failureCategory()).append("`\n");
            }
            if (result.failureReason() != null) {
                builder.append("- reason: ").append(result.failureReason()).append("\n");
            }
            if (result.environmentReason() != null) {
                builder.append("- environment: ").append(result.environmentReason()).append("\n");
            }
            if (result.qualityRationale() != null && !result.qualityRationale().isBlank()) {
                builder.append("- qualityRationale: ").append(result.qualityRationale()).append("\n");
            }
            if (!result.qualityEvidence().isEmpty()) {
                builder.append("- qualityEvidence: ").append(String.join("; ", result.qualityEvidence())).append("\n");
            }
            Set<String> failed = new LinkedHashSet<>();
            for (EvalAssertionResult assertion : result.assertions()) {
                if (assertion.status() != EvalAssertionResult.Status.PASSED) {
                    failed.add("- `" + assertion.type() + "` [" + assertion.status() + "] "
                            + "expected=" + assertion.expected() + ", actual=" + assertion.actual()
                            + (assertion.message() == null ? "" : ", message=" + assertion.message()));
                }
            }
            if (!failed.isEmpty()) {
                builder.append("- assertions:\n");
                for (String line : failed) {
                    builder.append("  ").append(line).append("\n");
                }
            }
            builder.append('\n');
        }
    }

    private long count(List<EvalRunResult> results, EvalRunResult.Outcome outcome) {
        return results.stream().filter(result -> result.outcome() == outcome).count();
    }

    private String safeName(String caseId) {
        return caseId == null ? "unknown" : caseId.replaceAll("[^a-zA-Z0-9._-]", "_");
    }

    private String safeCell(String value) {
        return value == null ? "" : value.replace("|", "\\|").replace("\n", " ");
    }
}
