package com.flocier.test.eval.baseline;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;

@JsonIgnoreProperties(ignoreUnknown = true)
public record EvalBaseline(
        int schemaVersion,
        String suite,
        String suiteVersion,
        String generatedAt,
        String environmentFingerprint,
        Map<String, CaseBaseline> cases
) {
    public EvalBaseline {
        cases = cases == null
                ? Map.of()
                : Collections.unmodifiableMap(new LinkedHashMap<>(cases));
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record CaseBaseline(
            String caseId,
            String lifecycle,
            String outcome,
            Double qualityScore,
            Map<String, String> assertionStatuses
    ) {
        public CaseBaseline {
            assertionStatuses = assertionStatuses == null
                    ? Map.of()
                    : Collections.unmodifiableMap(new LinkedHashMap<>(assertionStatuses));
        }
    }
}
