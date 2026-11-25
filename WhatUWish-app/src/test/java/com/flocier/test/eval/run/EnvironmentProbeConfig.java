package com.flocier.test.eval.run;

import java.net.URI;
import java.time.Duration;
import java.util.Arrays;
import java.util.List;

public record EnvironmentProbeConfig(
        URI pythonBaseUri,
        URI minioHealthUri,
        URI ragHealthUri,
        String mysqlHost,
        Integer mysqlPort,
        String redisHost,
        Integer redisPort,
        String pgvectorHost,
        Integer pgvectorPort,
        Duration timeout,
        URI embeddingBaseUri,
        String embeddingApiKey,
        String embeddingModel,
        boolean embeddingProbeEnabled,
        List<String> embeddingCompareModels
) {
    public EnvironmentProbeConfig {
        embeddingCompareModels = embeddingCompareModels == null
                ? List.of()
                : embeddingCompareModels.stream()
                .filter(model -> model != null && !model.isBlank())
                .map(String::trim)
                .distinct()
                .toList();
    }

    public EnvironmentProbeConfig(
            URI pythonBaseUri,
            URI minioHealthUri,
            URI ragHealthUri,
            String mysqlHost,
            Integer mysqlPort,
            String redisHost,
            Integer redisPort,
            String pgvectorHost,
            Integer pgvectorPort,
            Duration timeout
    ) {
        this(pythonBaseUri, minioHealthUri, ragHealthUri, mysqlHost, mysqlPort, redisHost, redisPort,
                pgvectorHost, pgvectorPort, timeout, null, null, "text-embedding-ada-002", false, List.of());
    }

    public EnvironmentProbeConfig(
            URI pythonBaseUri,
            URI minioHealthUri,
            URI ragHealthUri,
            String mysqlHost,
            Integer mysqlPort,
            String redisHost,
            Integer redisPort,
            String pgvectorHost,
            Integer pgvectorPort,
            Duration timeout,
            URI embeddingBaseUri,
            String embeddingApiKey,
            String embeddingModel,
            boolean embeddingProbeEnabled
    ) {
        this(pythonBaseUri, minioHealthUri, ragHealthUri, mysqlHost, mysqlPort, redisHost, redisPort,
                pgvectorHost, pgvectorPort, timeout, embeddingBaseUri, embeddingApiKey, embeddingModel,
                embeddingProbeEnabled, List.of());
    }

    public static EnvironmentProbeConfig fromSystemProperties() {
        return new EnvironmentProbeConfig(
                uri(System.getProperty("eval.python.baseUrl", "http://localhost:18081")),
                uri(System.getProperty("eval.minio.healthUrl",
                        "http://192.168.100.128:9000/minio/health/live")),
                uri(System.getProperty("eval.rag.healthUrl",
                        "http://192.168.100.128:9200/_cluster/health")),
                System.getProperty("eval.mysql.host", "localhost"),
                Integer.getInteger("eval.mysql.port", 3306),
                System.getProperty("eval.redis.host", "192.168.100.128"),
                Integer.getInteger("eval.redis.port", 6379),
                System.getProperty("eval.pgvector.host", "192.168.100.128"),
                Integer.getInteger("eval.pgvector.port", 5432),
                Duration.ofSeconds(Long.getLong("eval.probe.timeoutSeconds", 5L)),
                uri(System.getProperty("eval.embedding.baseUrl")),
                blankToNull(System.getProperty("eval.embedding.apiKey",
                        System.getenv("EVAL_EMBEDDING_API_KEY"))),
                System.getProperty("eval.embedding.model", "text-embedding-ada-002"),
                Boolean.parseBoolean(System.getProperty("eval.embedding.probeEnabled", "false")),
                csv(System.getProperty("eval.embedding.compareModels"))
        );
    }

    private static URI uri(String value) {
        return value == null || value.isBlank() ? null : URI.create(value);
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value;
    }

    private static List<String> csv(String value) {
        if (value == null || value.isBlank()) {
            return List.of();
        }
        return Arrays.stream(value.split(","))
                .map(String::trim)
                .filter(item -> !item.isBlank())
                .distinct()
                .toList();
    }
}
