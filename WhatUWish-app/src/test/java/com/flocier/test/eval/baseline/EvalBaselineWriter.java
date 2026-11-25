package com.flocier.test.eval.baseline;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.flocier.test.eval.model.EvalAssertionResult;
import com.flocier.test.eval.model.EvalRunResult;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;

public final class EvalBaselineWriter {
    private final ObjectMapper mapper;

    public EvalBaselineWriter() {
        this(new ObjectMapper().enable(SerializationFeature.INDENT_OUTPUT));
    }

    public EvalBaselineWriter(ObjectMapper mapper) {
        this.mapper = mapper;
    }

    public Path write(String suite, List<EvalRunResult> results, Path baselineDir) throws IOException {
        Map<String, EvalBaseline.CaseBaseline> cases = new LinkedHashMap<>();
        for (EvalRunResult result : results) {
            Map<String, String> assertionStatuses = new LinkedHashMap<>();
            int assertionIndex = 0;
            for (EvalAssertionResult assertion : result.assertions()) {
                assertionStatuses.put(assertion.type() + "[" + assertionIndex++ + "]", assertion.status().name());
            }
            cases.put(result.caseId(), new EvalBaseline.CaseBaseline(
                    result.caseId(),
                    result.lifecycle() == null ? "unknown" : result.lifecycle().jsonValue(),
                    result.outcome().name(),
                    result.qualityScore(),
                    assertionStatuses
            ));
        }
        String environmentFingerprint = results.stream()
                .map(EvalRunResult::environmentFingerprint)
                .filter(Objects::nonNull)
                .findFirst()
                .orElse("unknown");
        String suiteVersion = results.stream()
                .map(EvalRunResult::suiteVersion)
                .filter(Objects::nonNull)
                .findFirst()
                .orElse("v1");

        EvalBaseline baseline = new EvalBaseline(
                1,
                suite,
                suiteVersion,
                Instant.now().toString(),
                environmentFingerprint,
                cases
        );
        Files.createDirectories(baselineDir);
        Path target = baselineDir.resolve(suite + ".json");
        guardFingerprint(target, baseline);
        mapper.writerWithDefaultPrettyPrinter().writeValue(target.toFile(), baseline);
        return target;
    }

    private void guardFingerprint(Path target, EvalBaseline next) throws IOException {
        if (!Files.exists(target)) {
            return;
        }
        EvalBaseline previous = mapper.readValue(target.toFile(), EvalBaseline.class);
        String previousFingerprint = previous.environmentFingerprint();
        String nextFingerprint = next.environmentFingerprint();
        if (previousFingerprint == null || previousFingerprint.isBlank()) {
            return;
        }
        if (nextFingerprint != null && !previousFingerprint.equals(nextFingerprint)
                && !Boolean.getBoolean("eval.baseline.allowFingerprintChange")) {
            throw new IllegalStateException(
                    "baseline 环境指纹不一致，拒绝静默覆盖: " + previousFingerprint + " -> " + nextFingerprint
                            + "；确认后设置 -Deval.baseline.allowFingerprintChange=true");
        }
    }
}
