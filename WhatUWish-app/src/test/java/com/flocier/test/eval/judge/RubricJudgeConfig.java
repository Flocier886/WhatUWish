package com.flocier.test.eval.judge;

import java.net.URI;
import java.time.Duration;

public record RubricJudgeConfig(
        boolean enabled,
        URI baseUri,
        String model,
        String apiKey,
        Duration timeout
) {
    public static RubricJudgeConfig fromSystemProperties() {
        return new RubricJudgeConfig(
                Boolean.parseBoolean(System.getProperty("eval.judge.enabled", "false")),
                uri(System.getProperty("eval.judge.baseUrl", "http://127.0.0.1:3425")),
                blankToNull(System.getProperty("eval.judge.model", "workbuddy/deepseek-v4.1-flash")),
                blankToNull(System.getProperty("eval.judge.apiKey",
                        System.getenv("EVAL_JUDGE_API_KEY"))),
                Duration.ofSeconds(Long.getLong("eval.judge.timeoutSeconds", 60L))
        );
    }

    public boolean usable() {
        return enabled && baseUri != null && model != null && apiKey != null;
    }

    private static URI uri(String value) {
        return value == null || value.isBlank() ? null : URI.create(value);
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value;
    }
}
