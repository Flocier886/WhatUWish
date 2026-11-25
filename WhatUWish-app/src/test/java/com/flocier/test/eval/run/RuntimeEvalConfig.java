package com.flocier.test.eval.run;

import java.net.URI;
import java.time.Duration;

public record RuntimeEvalConfig(
        URI baseUri,
        String agentId,
        String model,
        String suiteVersion,
        String gitSha,
        Duration connectTimeout,
        Duration runTimeout,
        boolean runPlanned
) {
    public RuntimeEvalConfig(
            URI baseUri,
            String agentId,
            String model,
            String suiteVersion,
            String gitSha,
            Duration connectTimeout,
            Duration runTimeout
    ) {
        this(baseUri, agentId, model, suiteVersion, gitSha, connectTimeout, runTimeout, false);
    }

    public static RuntimeEvalConfig fromSystemProperties() {
        String baseUrl = System.getProperty("eval.baseUrl", "http://localhost:8091");
        String agentId = blankToNull(System.getProperty("eval.agentId"));
        String model = System.getProperty("eval.model", "default");
        String suiteVersion = System.getProperty("eval.suiteVersion", "v1");
        String gitSha = System.getProperty("eval.gitSha",
                System.getenv().getOrDefault("GIT_SHA", "unknown"));
        long timeoutSeconds = Long.getLong("eval.timeoutSeconds", 600L);
        return new RuntimeEvalConfig(
                URI.create(baseUrl),
                agentId,
                model,
                suiteVersion,
                gitSha,
                Duration.ofSeconds(10),
                Duration.ofSeconds(Math.max(30L, timeoutSeconds)),
                Boolean.parseBoolean(System.getProperty("eval.runPlanned", "false"))
        );
    }

    public String fingerprint() {
        return baseUri + "|" + (agentId == null ? "auto" : agentId) + "|" + model;
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value.trim();
    }
}
