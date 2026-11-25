package com.flocier.test.eval.run;

import com.flocier.test.eval.model.EvalCase;
import com.flocier.test.eval.model.EvalLifecycleStatus;
import com.sun.net.httpserver.HttpServer;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class EnvironmentProbeTest {
    private HttpServer server;
    private URI baseUri;
    private final AtomicBoolean browserConnected = new AtomicBoolean(true);

    @Before
    public void startServer() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        baseUri = URI.create("http://127.0.0.1:" + server.getAddress().getPort());
        server.createContext("/api/v1/runtime-events/agents", exchange ->
                json(exchange, 200, "{\"code\":\"0000\",\"data\":[{\"agentId\":\"test-agent\",\"available\":true}]}"));
        server.createContext("/api/v1/health", exchange -> json(exchange, 200, "{\"status\":\"UP\"}"));
        server.createContext("/minio/health/live", exchange -> json(exchange, 200, "{}"));
        server.createContext("/_cluster/health", exchange -> json(exchange, 200, "{\"status\":\"green\"}"));
        server.createContext("/v1/embeddings", exchange -> json(exchange, 200, "{\"data\":[]}"));
        server.createContext("/embedding-429/v1/embeddings", exchange -> json(exchange, 429, "{}"));
        server.createContext("/embedding-matrix/v1/embeddings", exchange -> {
            String requestBody = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            json(exchange, requestBody.contains("text-embedding-3-small") ? 200 : 429, "{\"data\":[]}");
        });
        server.createContext("/api/v1/browser/status", exchange -> json(exchange, 200,
                "{\"code\":\"0000\",\"data\":{\"connected\":" + browserConnected.get()
                        + ",\"tabUrl\":\"https://example.com\"}}"));
        server.createContext("/api/v1/agent-browser/status", exchange -> json(exchange, 200,
                "{\"code\":\"0000\",\"data\":{\"exists\":true,\"agentSessionId\":\"session-1\","
                        + "\"reconstructed\":false}}"));
        server.start();
    }

    @After
    public void stopServer() {
        if (server != null) {
            server.stop(0);
        }
    }

    @Test
    public void probePassesWhenRequiredHttpServicesAreAvailable() {
        EnvironmentProbe probe = new EnvironmentProbe(config(baseUri));

        EnvironmentProbeResult result = probe.probe(
                evalCase(List.of("python-tools", "minio", "rag", "model")),
                baseUri,
                "test-agent"
        );

        assertTrue(result.reason(), result.ok());
        assertTrue(result.checks().stream()
                .filter(check -> check.status() == EnvironmentProbeResult.ProbeCheck.Status.FAILED)
                .toList().isEmpty());
    }

    @Test
    public void probeBlocksWhenRequiredPythonServiceIsUnavailable() {
        EnvironmentProbe probe = new EnvironmentProbe(config(URI.create("http://127.0.0.1:1")));

        EnvironmentProbeResult result = probe.probe(
                evalCase(List.of("python-tools")),
                baseUri,
                "test-agent"
        );

        assertFalse(result.ok());
        assertTrue(result.reason().contains("python-tools"));
    }

    @Test
    public void probePassesWhenEmbeddingProviderIsAvailable() {
        EnvironmentProbe probe = new EnvironmentProbe(configWithEmbedding(baseUri));

        EnvironmentProbeResult result = probe.probe(
                evalCase(List.of("embedding-provider")),
                baseUri,
                "test-agent"
        );

        assertTrue(result.reason(), result.ok());
    }

    @Test
    public void probeBlocksWhenEmbeddingProviderRateLimited() {
        EnvironmentProbe probe = new EnvironmentProbe(
                configWithEmbedding(URI.create(baseUri + "/embedding-429")));

        EnvironmentProbeResult result = probe.probe(
                evalCase(List.of("embedding-provider")),
                baseUri,
                "test-agent"
        );

        assertFalse(result.ok());
        assertTrue(result.reason().contains("embedding-provider"));
        assertTrue(result.reason().contains("429"));
    }

    @Test
    public void probeReportsEmbeddingModelMatrixWhenConfiguredModelIsRateLimited() {
        EnvironmentProbe probe = new EnvironmentProbe(
                configWithEmbeddingMatrix(URI.create(baseUri + "/embedding-matrix")));

        EnvironmentProbeResult result = probe.probe(
                evalCase(List.of("embedding-provider")),
                baseUri,
                "test-agent"
        );

        assertFalse(result.ok());
        assertTrue(result.reason().contains("embedding-provider"));
        assertTrue(result.reason().contains("text-embedding-ada-002=HTTP 429"));
        assertTrue(result.reason().contains("text-embedding-3-small=HTTP 200"));
    }

    @Test
    public void probePassesWhenBrowserRelayAndAgentBrowserAreAvailable() {
        EnvironmentProbe probe = new EnvironmentProbe(config(baseUri));

        EnvironmentProbeResult result = probe.probe(
                evalCase(List.of("browser-relay", "agent-browser")),
                baseUri,
                "test-agent"
        );

        assertTrue(result.reason(), result.ok());
    }

    @Test
    public void probeBlocksWhenBrowserRelayIsDisconnected() {
        browserConnected.set(false);
        EnvironmentProbe probe = new EnvironmentProbe(config(baseUri));

        EnvironmentProbeResult result = probe.probe(
                evalCase(List.of("browser-relay")),
                baseUri,
                "test-agent"
        );

        assertFalse(result.ok());
        assertTrue(result.reason().contains("browser-relay"));
    }

    private EnvironmentProbeConfig config(URI pythonBaseUri) {
        return new EnvironmentProbeConfig(
                pythonBaseUri,
                URI.create(baseUri + "/minio/health/live"),
                URI.create(baseUri + "/_cluster/health"),
                null, null, null, null, null, null,
                Duration.ofSeconds(2)
        );
    }

    private EnvironmentProbeConfig configWithEmbedding(URI embeddingBaseUri) {
        return new EnvironmentProbeConfig(
                baseUri,
                URI.create(baseUri + "/minio/health/live"),
                URI.create(baseUri + "/_cluster/health"),
                null, null, null, null, null, null,
                Duration.ofSeconds(2),
                embeddingBaseUri,
                "test-key",
                "text-embedding-ada-002",
                true
        );
    }

    private EnvironmentProbeConfig configWithEmbeddingMatrix(URI embeddingBaseUri) {
        return new EnvironmentProbeConfig(
                baseUri,
                URI.create(baseUri + "/minio/health/live"),
                URI.create(baseUri + "/_cluster/health"),
                null, null, null, null, null, null,
                Duration.ofSeconds(2),
                embeddingBaseUri,
                "test-key",
                "text-embedding-ada-002",
                true,
                List.of("text-embedding-3-small")
        );
    }

    private EvalCase evalCase(List<String> requires) {
        return new EvalCase(
                1,
                "environment.probe",
                "environment probe",
                "smoke",
                "runtime",
                "P0",
                EvalLifecycleStatus.ACTIVE,
                "eval",
                null,
                null,
                new EvalCase.EvalInput(List.of("test"), List.of(), List.of()),
                new EvalCase.EvalEnvironment("local", requires, "default"),
                new EvalCase.EvalConstraints(List.of(), List.of(), 5, 5, 10_000L),
                List.of(Map.of("type", "max_steps", "max", 5)),
                null,
                1,
                List.of("test")
        );
    }

    private void json(com.sun.net.httpserver.HttpExchange exchange, int status, String body) throws IOException {
        exchange.getResponseHeaders().add("Content-Type", "application/json");
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        exchange.sendResponseHeaders(status, bytes.length);
        try (OutputStream output = exchange.getResponseBody()) {
            output.write(bytes);
        }
    }
}
