package com.flocier.test.eval.run;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.flocier.test.eval.loader.EvalCaseLoader;
import com.flocier.test.eval.model.EvalCase;
import com.flocier.test.eval.model.EvalRunResult;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNotEquals;

public class RuntimeHttpEvalRunnerTest {
    private static final Path EVALUATION_ROOT = Paths.get("src/test/resources/evaluation");

    @Rule
    public TemporaryFolder temporaryFolder = new TemporaryFolder();

    private final ObjectMapper mapper = new ObjectMapper();
    private HttpServer server;
    private int port;
    private AtomicInteger sessionCounter;
    private AtomicReference<String> agentsAuthorization;
    private AtomicReference<String> sessionAuthorization;
    private AtomicReference<String> runAuthorization;
    private AtomicReference<String> replayAuthorization;

    @Before
    public void startServer() throws IOException {
        sessionCounter = new AtomicInteger();
        agentsAuthorization = new AtomicReference<>();
        sessionAuthorization = new AtomicReference<>();
        runAuthorization = new AtomicReference<>();
        replayAuthorization = new AtomicReference<>();
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        port = server.getAddress().getPort();
        server.createContext("/api/v1/runtime-events/agents", exchange -> {
                agentsAuthorization.set(exchange.getRequestHeaders().getFirst("Authorization"));
                json(exchange, 200, "{\"code\":\"0000\",\"data\":[{\"agentId\":\"test-agent\",\"available\":true}]}");
        });
        server.createContext("/api/v1/conversation-files/sessions", exchange -> {
            sessionAuthorization.set(exchange.getRequestHeaders().getFirst("Authorization"));
            if ("POST".equals(exchange.getRequestMethod())) {
                int sequence = sessionCounter.incrementAndGet();
                String sessionId = sequence == 1 ? "session-test" : "session-test-" + sequence;
                json(exchange, 200, "{\"code\":\"0000\",\"data\":{\"sessionId\":\"" + sessionId + "\"}}");
            } else {
                json(exchange, 404, "{}");
            }
        });
        server.createContext("/api/v1/conversation-files/sessions/session-test/files", exchange ->
                json(exchange, 200, "{\"code\":\"0000\",\"data\":{\"fileId\":\"file-1\"}}"));
        server.createContext("/api/v1/runtime-events/run", exchange -> {
            runAuthorization.set(exchange.getRequestHeaders().getFirst("Authorization"));
            sse(exchange);
        });
        server.createContext("/api/v1/runtime-events/runs/run-test", exchange -> {
            replayAuthorization.set(exchange.getRequestHeaders().getFirst("Authorization"));
            json(exchange, 200, replayJson());
        });
        server.createContext("/api/v1/artifacts/runs/run-test/art-1/download", exchange ->
                bytes(exchange, "md".getBytes(StandardCharsets.UTF_8)));
        server.setExecutor(Executors.newCachedThreadPool());
        server.start();
    }

    @After
    public void stopServer() {
        if (server != null) {
            server.stop(0);
        }
    }

    @Test
    public void runnerCollectsSseReplayArtifactAndPassesAssertions() throws Exception {
        Path caseFile = temporaryFolder.newFile("runtime-mock.case.json").toPath();
        Files.writeString(caseFile, """
                {
                  "schemaVersion": 1,
                  "caseId": "runtime.mock-pass",
                  "suite": "smoke",
                  "capability": "runtime",
                  "priority": "P0",
                  "status": "active",
                  "input": {
                    "messages": ["test"],
                    "attachments": ["fixtures/docs/brief.md"]
                  },
                  "assertions": [
                    { "type": "tool_called", "name": "bash", "min": 1 },
                    { "type": "artifact_exists", "mime": "text/markdown" },
                    { "type": "artifact_downloadable", "mime": "text/markdown" },
                    { "type": "preview_kind", "mime": "text/markdown", "kind": "markdown/v1" },
                    { "type": "no_field_leak", "fields": ["storageKey"] },
                    { "type": "ledger_fact_complete" },
                    { "type": "replay_equals_live" },
                    { "type": "answer_cites_sources", "min": 1 }
                  ]
                }
                """);

        EvalCase evalCase = new EvalCaseLoader(EVALUATION_ROOT, mapper).load(caseFile);
        RuntimeEvalConfig config = new RuntimeEvalConfig(
                URI.create("http://127.0.0.1:" + port),
                "test-agent",
                "test-model",
                "v1",
                "git-test",
                Duration.ofSeconds(5),
                Duration.ofSeconds(30)
        );

        EvalRunResult result = new RuntimeHttpEvalRunner(config, EVALUATION_ROOT, mapper).runOne(evalCase);

        assertEquals(result.failureReason(), EvalRunResult.Outcome.PASSED, result.outcome());
        assertEquals("run-test", result.trace().runId());
        assertEquals("request-test", result.trace().requestId());
        assertEquals("结论见 [1]", result.trace().finalAnswer());
        assertEquals(1, result.trace().toolCalls().size());
        assertEquals("bash", result.trace().toolCalls().get(0).toolName());
        assertEquals(1, result.trace().artifacts().size());
        assertEquals("markdown/v1", result.trace().artifacts().get(0).previewKind());
        assertNotNull(result.trace().artifacts().get(0).sha256());
        assertFalse(result.trace().replayEvents().isEmpty());
    }

    @Test
    public void runnerAddsBearerTokenForAuthenticatedRuntimeApis() throws Exception {
        Path caseFile = temporaryFolder.newFile("runtime-auth.case.json").toPath();
        Files.writeString(caseFile, """
                {
                  "schemaVersion": 1,
                  "caseId": "runtime.auth-required",
                  "suite": "smoke",
                  "capability": "runtime",
                  "priority": "P0",
                  "status": "active",
                  "input": { "messages": ["test"] },
                  "assertions": [
                    { "type": "answer_contains_all", "items": ["结论见 [1]"] }
                  ]
                }
                """);
        EvalCase evalCase = new EvalCaseLoader(EVALUATION_ROOT, mapper).load(caseFile);
        RuntimeEvalConfig config = new RuntimeEvalConfig(
                URI.create("http://127.0.0.1:" + port),
                "test-agent",
                "test-model",
                "v1",
                "git-test",
                Duration.ofSeconds(5),
                Duration.ofSeconds(30)
        );
        String previous = System.getProperty(EvalAuth.TOKEN_PROPERTY);
        System.setProperty(EvalAuth.TOKEN_PROPERTY, "test-token");
        try {
            EvalRunResult result = new RuntimeHttpEvalRunner(config, EVALUATION_ROOT, mapper).runOne(evalCase);
            assertEquals(result.failureReason(), EvalRunResult.Outcome.PASSED, result.outcome());
            assertNotNull(agentsAuthorization.get());
            assertEquals("Bearer test-token", agentsAuthorization.get());
            assertEquals("Bearer test-token", sessionAuthorization.get());
            assertEquals("Bearer test-token", runAuthorization.get());
            assertEquals("Bearer test-token", replayAuthorization.get());
        } finally {
            if (previous == null) {
                System.clearProperty(EvalAuth.TOKEN_PROPERTY);
            } else {
                System.setProperty(EvalAuth.TOKEN_PROPERTY, previous);
            }
        }
    }

    @Test
    public void runnerCreatesIndependentSessionsAndPreservesSessionKeys() throws Exception {
        Path caseFile = temporaryFolder.newFile("runtime-multi-session.case.json").toPath();
        Files.writeString(caseFile, """
                {
                  "schemaVersion": 1,
                  "caseId": "runtime.multi-session",
                  "suite": "capability",
                  "capability": "memory",
                  "priority": "P1",
                  "status": "active",
                  "input": {
                    "sessions": [
                      { "sessionKey": "alpha", "turns": [ { "messages": ["alpha"] } ] },
                      { "sessionKey": "beta", "turns": [ { "messages": ["beta"] } ] }
                    ]
                  },
                  "assertions": [
                    { "type": "run_count_at_least", "min": 2 },
                    { "type": "answer_contains_all", "items": ["[1]"] }
                  ]
                }
                """);

        EvalCase evalCase = new EvalCaseLoader(EVALUATION_ROOT, mapper).load(caseFile);
        RuntimeEvalConfig config = new RuntimeEvalConfig(
                URI.create("http://127.0.0.1:" + port),
                "test-agent",
                "test-model",
                "v1",
                "git-test",
                Duration.ofSeconds(5),
                Duration.ofSeconds(30)
        );

        EvalRunResult result = new RuntimeHttpEvalRunner(config, EVALUATION_ROOT, mapper).runOne(evalCase);

        assertEquals(result.failureReason(), EvalRunResult.Outcome.PASSED, result.outcome());
        assertEquals(2, result.trace().runs().size());
        assertEquals("alpha", result.trace().runs().get(0).sessionKey());
        assertEquals("beta", result.trace().runs().get(1).sessionKey());
        assertNotEquals(
                result.trace().runs().get(0).sessionId(),
                result.trace().runs().get(1).sessionId()
        );
    }

    private void sse(HttpExchange exchange) throws IOException {
        exchange.getResponseHeaders().add("Content-Type", "text/event-stream");
        exchange.getResponseHeaders().add("X-Run-Id", "run-test");
        exchange.getResponseHeaders().add("X-Request-Id", "request-test");
        exchange.sendResponseHeaders(200, 0);
        String body = String.join("\n\n",
                events().stream().map(event -> "event: runtime-event\ndata: " + event).toList()) + "\n\n";
        try (OutputStream output = exchange.getResponseBody()) {
            output.write(body.getBytes(StandardCharsets.UTF_8));
            output.flush();
        }
    }

    private String replayJson() {
        String events = String.join(",", events());
        return "{\"code\":\"0000\",\"data\":{\"runId\":\"run-test\",\"events\":[" + events + "]}}";
    }

    private List<String> events() {
        return List.of(
                "{\"eventType\":\"RUN_STARTED\",\"sequence\":1,\"runId\":\"run-test\",\"requestId\":\"request-test\",\"payload\":{\"status\":\"RUNNING\"}}",
                "{\"eventType\":\"TOOL_STARTED\",\"sequence\":2,\"runId\":\"run-test\",\"requestId\":\"request-test\",\"payload\":{\"toolInvocationId\":\"ti-1\",\"toolCallId\":\"tc-1\",\"dispatchOrder\":0,\"toolName\":\"bash\",\"status\":\"RUNNING\",\"argumentsSummary\":\"echo hi\"}}",
                "{\"eventType\":\"TOOL_RESULT\",\"sequence\":3,\"runId\":\"run-test\",\"requestId\":\"request-test\",\"payload\":{\"toolInvocationId\":\"ti-1\",\"toolCallId\":\"tc-1\",\"dispatchOrder\":0,\"toolName\":\"bash\",\"status\":\"SUCCESS\",\"observation\":\"hi\"}}",
                "{\"eventType\":\"ARTIFACT_CREATED\",\"sequence\":4,\"runId\":\"run-test\",\"requestId\":\"request-test\",\"payload\":{\"artifactId\":\"art-1\",\"mimeType\":\"text/markdown\",\"size\":2,\"preview\":{\"kind\":\"markdown\",\"schemaVersion\":\"v1\"},\"downloadSupported\":true}}",
                "{\"eventType\":\"RUN_COMPLETED\",\"sequence\":5,\"runId\":\"run-test\",\"requestId\":\"request-test\",\"payload\":{\"status\":\"COMPLETED\",\"summary\":\"结论见 [1]\"}}"
        );
    }

    private void json(HttpExchange exchange, int status, String body) throws IOException {
        exchange.getResponseHeaders().add("Content-Type", "application/json");
        bytes(exchange, status, body.getBytes(StandardCharsets.UTF_8));
    }

    private void bytes(HttpExchange exchange, byte[] body) throws IOException {
        bytes(exchange, 200, body);
    }

    private void bytes(HttpExchange exchange, int status, byte[] body) throws IOException {
        exchange.sendResponseHeaders(status, body.length);
        try (OutputStream output = exchange.getResponseBody()) {
            output.write(body);
        }
    }
}
