package com.flocier.test.eval.run;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.flocier.test.eval.model.EvalCase;

import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

public final class EnvironmentProbe {
    private static final Set<String> PYTHON_REQUIREMENTS = Set.of("python", "python-tools");
    private static final Set<String> RAG_REQUIREMENTS = Set.of("rag", "elasticsearch", "bm25");

    private final EnvironmentProbeConfig config;
    private final ObjectMapper mapper;
    private final HttpClient client;

    public EnvironmentProbe(EnvironmentProbeConfig config) {
        this(config, new ObjectMapper());
    }

    public EnvironmentProbe(EnvironmentProbeConfig config, ObjectMapper mapper) {
        this.config = config;
        this.mapper = mapper;
        this.client = HttpClient.newBuilder()
                .connectTimeout(config.timeout())
                .build();
    }

    public EnvironmentProbeResult probe(EvalCase evalCase, URI runtimeBaseUri, String configuredAgentId) {
        List<EnvironmentProbeResult.ProbeCheck> checks = new ArrayList<>();
        RuntimeAgentCheck runtime = probeRuntime(runtimeBaseUri, configuredAgentId);
        checks.add(runtime.check());
        if (!runtime.ok()) {
            return blocked(runtime.check().detail(), null, checks);
        }

        for (String requirement : evalCase.environment().requires()) {
            String normalized = requirement == null ? "" : requirement.trim().toLowerCase(Locale.ROOT);
            switch (normalized) {
                case "mysql" -> checks.add(tcpCheck("mysql", config.mysqlHost(), config.mysqlPort()));
                case "redis" -> checks.add(tcpCheck("redis", config.redisHost(), config.redisPort()));
                case "pgvector" -> checks.add(tcpCheck("pgvector", config.pgvectorHost(), config.pgvectorPort()));
                case "minio" -> checks.add(httpCheck("minio", config.minioHealthUri()));
                case "browser-relay", "browser" -> checks.add(browserRelayCheck(runtimeBaseUri));
                case "agent-browser" -> checks.add(agentBrowserCheck(runtimeBaseUri));
                case "embedding", "embedding-provider" -> checks.add(embeddingCheck());
                case "model" -> checks.add(new EnvironmentProbeResult.ProbeCheck(
                        "model", EnvironmentProbeResult.ProbeCheck.Status.SKIPPED,
                        "由 runtime agents 可用性覆盖，未单独探测模型端点"));
                default -> {
                    if (PYTHON_REQUIREMENTS.contains(normalized)) {
                        checks.add(httpCheck("python-tools", config.pythonBaseUri() == null
                                ? null
                                : resolve(config.pythonBaseUri(), "/api/v1/health")));
                    } else if (RAG_REQUIREMENTS.contains(normalized)) {
                        checks.add(httpCheck("rag", config.ragHealthUri()));
                    } else {
                        checks.add(new EnvironmentProbeResult.ProbeCheck(
                                normalized, EnvironmentProbeResult.ProbeCheck.Status.SKIPPED,
                                "未注册该依赖的探测器"));
                    }
                }
            }
        }

        List<String> failures = checks.stream()
                .filter(check -> check.status() == EnvironmentProbeResult.ProbeCheck.Status.FAILED)
                .map(check -> check.name() + ": " + check.detail())
                .toList();
        if (!failures.isEmpty()) {
            return blocked(String.join("; ", failures), runtime.agentId(), checks);
        }
        return new EnvironmentProbeResult(true, runtime.agentId(), null, checks);
    }

    private RuntimeAgentCheck probeRuntime(URI baseUri, String configuredAgentId) {
        try {
            HttpResponse<String> response = client.send(
                    get(resolve(baseUri, "/api/v1/runtime-events/agents")),
                    HttpResponse.BodyHandlers.ofString()
            );
            if (response.statusCode() != 200) {
                return new RuntimeAgentCheck(false, null,
                        failed("runtime", "agents HTTP " + response.statusCode()));
            }
            JsonNode data = mapper.readTree(response.body()).path("data");
            if (!data.isArray() || data.isEmpty()) {
                return new RuntimeAgentCheck(false, null,
                        failed("runtime", "no runtime agents returned"));
            }
            if (configuredAgentId != null) {
                for (JsonNode agent : data) {
                    if (configuredAgentId.equals(agent.path("agentId").asText())) {
                        return new RuntimeAgentCheck(true, configuredAgentId,
                                passed("runtime", "configured agent available: " + configuredAgentId));
                    }
                }
                return new RuntimeAgentCheck(false, null,
                        failed("runtime", "configured agent not found: " + configuredAgentId));
            }
            for (JsonNode agent : data) {
                if (agent.path("available").asBoolean(false)) {
                    String agentId = agent.path("agentId").asText();
                    if (agentId != null && !agentId.isBlank()) {
                        return new RuntimeAgentCheck(true, agentId,
                                passed("runtime", "available agent: " + agentId));
                    }
                }
            }
            return new RuntimeAgentCheck(false, null,
                    failed("runtime", "no available runtime agent"));
        } catch (Exception exception) {
            return new RuntimeAgentCheck(false, null,
                    failed("runtime", exception.getClass().getSimpleName() + ": " + exception.getMessage()));
        }
    }

    private EnvironmentProbeResult.ProbeCheck httpCheck(String name, URI uri) {
        if (uri == null) {
            return new EnvironmentProbeResult.ProbeCheck(
                    name, EnvironmentProbeResult.ProbeCheck.Status.SKIPPED, "未配置探测地址");
        }
        try {
            HttpResponse<Void> response = client.send(
                    HttpRequest.newBuilder(uri).timeout(config.timeout()).GET().build(),
                    HttpResponse.BodyHandlers.discarding()
            );
            if (response.statusCode() >= 200 && response.statusCode() < 300) {
                return passed(name, "HTTP " + response.statusCode() + " " + uri);
            }
            return failed(name, "HTTP " + response.statusCode() + " " + uri);
        } catch (Exception exception) {
            return failed(name, exception.getClass().getSimpleName() + ": " + exception.getMessage());
        }
    }

    private EnvironmentProbeResult.ProbeCheck embeddingCheck() {
        if (!config.embeddingProbeEnabled()) {
            return new EnvironmentProbeResult.ProbeCheck(
                    "embedding-provider",
                    EnvironmentProbeResult.ProbeCheck.Status.SKIPPED,
                    "未启用 embedding provider 主动探测；设置 eval.embedding.probeEnabled=true 后才会请求"
            );
        }
        if (config.embeddingBaseUri() == null || config.embeddingApiKey() == null) {
            return new EnvironmentProbeResult.ProbeCheck(
                    "embedding-provider",
                    EnvironmentProbeResult.ProbeCheck.Status.SKIPPED,
                    "未配置 embedding baseUrl/apiKey"
            );
        }

        List<String> models = new ArrayList<>();
        if (config.embeddingModel() != null && !config.embeddingModel().isBlank()) {
            models.add(config.embeddingModel());
        }
        for (String model : config.embeddingCompareModels()) {
            if (!models.contains(model)) {
                models.add(model);
            }
        }
        if (models.isEmpty()) {
            return new EnvironmentProbeResult.ProbeCheck(
                    "embedding-provider",
                    EnvironmentProbeResult.ProbeCheck.Status.SKIPPED,
                    "未配置 embedding model"
            );
        }

        Map<String, ProbeOutcome> outcomes = new LinkedHashMap<>();
        boolean configuredModelOk = false;
        for (String model : models) {
            ProbeOutcome outcome = probeEmbeddingModel(model);
            outcomes.put(model, outcome);
            if (model.equals(config.embeddingModel()) && outcome.ok()) {
                configuredModelOk = true;
            }
        }
        String detail = outcomes.entrySet().stream()
                .map(entry -> entry.getKey() + "=" + entry.getValue().detail())
                .collect(Collectors.joining("; "));
        return configuredModelOk
                ? passed("embedding-provider", detail)
                : failed("embedding-provider", detail);
    }

    private ProbeOutcome probeEmbeddingModel(String model) {
        try {
            Map<String, Object> body = new LinkedHashMap<>();
            body.put("input", "eval-probe");
            body.put("model", model);
            HttpRequest request = HttpRequest.newBuilder(resolveEmbedding(config.embeddingBaseUri()))
                    .timeout(config.timeout())
                    .header("Content-Type", "application/json")
                    .header("Authorization", "Bearer " + config.embeddingApiKey())
                    .POST(HttpRequest.BodyPublishers.ofString(
                            mapper.writeValueAsString(body), StandardCharsets.UTF_8))
                    .build();
            HttpResponse<Void> response = client.send(request, HttpResponse.BodyHandlers.discarding());
            if (response.statusCode() >= 200 && response.statusCode() < 300) {
                return new ProbeOutcome(true, "HTTP " + response.statusCode());
            }
            String detail = response.statusCode() == 429
                    ? "HTTP 429 provider 限流或配额不足"
                    : "HTTP " + response.statusCode();
            return new ProbeOutcome(false, detail);
        } catch (Exception exception) {
            return new ProbeOutcome(false,
                    exception.getClass().getSimpleName() + ": " + exception.getMessage());
        }
    }

    private EnvironmentProbeResult.ProbeCheck browserRelayCheck(URI runtimeBaseUri) {
        try {
            HttpResponse<String> response = client.send(
                    get(resolve(runtimeBaseUri, "/api/v1/browser/status")),
                    HttpResponse.BodyHandlers.ofString()
            );
            if (response.statusCode() != 200) {
                return failed("browser-relay", "status HTTP " + response.statusCode());
            }
            JsonNode data = mapper.readTree(response.body()).path("data");
            if (data.path("connected").asBoolean(false)) {
                return passed("browser-relay", "connected: " + data.path("tabUrl").asText("unknown"));
            }
            return failed("browser-relay", "浏览器扩展未连接");
        } catch (Exception exception) {
            return failed("browser-relay",
                    exception.getClass().getSimpleName() + ": " + exception.getMessage());
        }
    }

    private EnvironmentProbeResult.ProbeCheck agentBrowserCheck(URI runtimeBaseUri) {
        try {
            HttpResponse<String> response = client.send(
                    get(resolve(runtimeBaseUri, "/api/v1/agent-browser/status")),
                    HttpResponse.BodyHandlers.ofString()
            );
            if (response.statusCode() != 200) {
                return failed("agent-browser", "status HTTP " + response.statusCode());
            }
            JsonNode data = mapper.readTree(response.body()).path("data");
            if (!data.path("exists").asBoolean(false)) {
                return failed("agent-browser", "远端浏览器会话不存在");
            }
            if (data.path("reconstructed").asBoolean(false)) {
                return failed("agent-browser", "远端浏览器会话已重建，登录态可能丢失");
            }
            return passed("agent-browser", "session=" + data.path("agentSessionId").asText("unknown"));
        } catch (Exception exception) {
            return failed("agent-browser",
                    exception.getClass().getSimpleName() + ": " + exception.getMessage());
        }
    }

    private EnvironmentProbeResult.ProbeCheck tcpCheck(String name, String host, Integer port) {
        if (host == null || host.isBlank() || port == null || port <= 0) {
            return new EnvironmentProbeResult.ProbeCheck(
                    name, EnvironmentProbeResult.ProbeCheck.Status.SKIPPED, "未配置 host/port");
        }
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress(host, port), (int) config.timeout().toMillis());
            return passed(name, host + ":" + port);
        } catch (Exception exception) {
            return failed(name, host + ":" + port + " " + exception.getClass().getSimpleName()
                    + ": " + exception.getMessage());
        }
    }

    private EnvironmentProbeResult blocked(
            String reason,
            String agentId,
            List<EnvironmentProbeResult.ProbeCheck> checks
    ) {
        return new EnvironmentProbeResult(false, agentId, reason, checks);
    }

    private EnvironmentProbeResult.ProbeCheck passed(String name, String detail) {
        return new EnvironmentProbeResult.ProbeCheck(
                name, EnvironmentProbeResult.ProbeCheck.Status.PASSED, detail);
    }

    private EnvironmentProbeResult.ProbeCheck failed(String name, String detail) {
        return new EnvironmentProbeResult.ProbeCheck(
                name, EnvironmentProbeResult.ProbeCheck.Status.FAILED, detail);
    }

    private HttpRequest get(URI uri) {
        return EvalAuth.apply(HttpRequest.newBuilder(uri).timeout(config.timeout())).GET().build();
    }

    private URI resolve(URI baseUri, String path) {
        if (baseUri == null) {
            throw new IllegalArgumentException("未配置基础地址: " + path);
        }
        return URI.create(baseUri.toString().replaceAll("/$", "") + path);
    }

    private URI resolveEmbedding(URI baseUri) {
        String normalized = baseUri.toString().replaceAll("/$", "");
        if (normalized.endsWith("/v1")) {
            return URI.create(normalized + "/embeddings");
        }
        return URI.create(normalized + "/v1/embeddings");
    }

    private record RuntimeAgentCheck(
            boolean ok,
            String agentId,
            EnvironmentProbeResult.ProbeCheck check
    ) {
    }

    private record ProbeOutcome(boolean ok, String detail) {
    }
}
