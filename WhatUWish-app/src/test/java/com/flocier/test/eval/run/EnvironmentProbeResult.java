package com.flocier.test.eval.run;

import java.util.List;

public record EnvironmentProbeResult(
        boolean ok,
        String agentId,
        String reason,
        List<ProbeCheck> checks
) {
    public EnvironmentProbeResult {
        checks = checks == null ? List.of() : List.copyOf(checks);
    }

    public record ProbeCheck(String name, Status status, String detail) {
        public enum Status {
            PASSED,
            FAILED,
            SKIPPED
        }
    }
}
