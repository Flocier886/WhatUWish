package com.flocier.test.eval.judge;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.flocier.test.eval.model.EvalCase;
import com.flocier.test.eval.model.EvalLifecycleStatus;
import com.flocier.test.eval.model.EvalTrace;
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
import java.util.Optional;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class HttpRubricJudgeTest {
    private HttpServer server;
    private URI baseUri;

    @Before
    public void startServer() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        baseUri = URI.create("http://127.0.0.1:" + server.getAddress().getPort());
        server.createContext("/v1/chat/completions", exchange -> {
            String content = "{\"score\":0.9,\"evidence\":[\"答案引用了工具证据\"],\"rationale\":\"符合 rubric\"}";
            String body = "{\"choices\":[{\"message\":{\"content\":"
                    + new ObjectMapper().writeValueAsString(content) + "}}]}";
            json(exchange, 200, body);
        });
        server.createContext("/empty-evidence/v1/chat/completions", exchange -> {
            String content = "{\"score\":0.9,\"evidence\":[],\"rationale\":\"没有证据\"}";
            String body = "{\"choices\":[{\"message\":{\"content\":"
                    + new ObjectMapper().writeValueAsString(content) + "}}]}";
            json(exchange, 200, body);
        });
        server.start();
    }

    @After
    public void stopServer() {
        if (server != null) {
            server.stop(0);
        }
    }

    @Test
    public void returnsScoreWhenJudgeProvidesEvidence() {
        HttpRubricJudge judge = new HttpRubricJudge(config(baseUri), new ObjectMapper());

        Optional<RubricJudge.RubricScore> result = judge.score(evalCase(), trace());

        assertTrue(result.isPresent());
        assertEquals(0.9, result.get().score(), 0.0001);
        assertEquals(1, result.get().evidence().size());
    }

    @Test
    public void returnsEmptyWhenJudgeProvidesNoEvidence() {
        HttpRubricJudge judge = new HttpRubricJudge(
                config(URI.create(baseUri + "/empty-evidence")), new ObjectMapper());

        Optional<RubricJudge.RubricScore> result = judge.score(evalCase(), trace());

        assertFalse(result.isPresent());
    }

    @Test
    public void returnsEmptyWhenRubricIsMissing() {
        HttpRubricJudge judge = new HttpRubricJudge(config(baseUri), new ObjectMapper());

        Optional<RubricJudge.RubricScore> result = judge.score(evalCaseWithoutRubric(), trace());

        assertFalse(result.isPresent());
    }

    private RubricJudgeConfig config(URI baseUri) {
        return new RubricJudgeConfig(true, baseUri, "test-model", "test-key", Duration.ofSeconds(2));
    }

    private EvalCase evalCase() {
        return evalCase(true);
    }

    private EvalCase evalCaseWithoutRubric() {
        return evalCase(false);
    }

    private EvalCase evalCase(boolean withRubric) {
        return new EvalCase(
                1, "judge.test", "judge test", "capability", "memory", "P1",
                EvalLifecycleStatus.ACTIVE, "eval", null, null,
                new EvalCase.EvalInput(List.of("请回答问题"), List.of(), List.of()),
                new EvalCase.EvalEnvironment("local", List.of(), "default"),
                new EvalCase.EvalConstraints(List.of(), List.of(), 5, 5, 10_000L),
                List.of(Map.of("type", "rubric_score_at_least", "threshold", 0.8)),
                withRubric ? new EvalCase.EvalRubric("judge.test.v1", 0.8, List.of("答案有证据")) : null,
                1,
                List.of("judge")
        );
    }

    private EvalTrace trace() {
        return new EvalTrace(
                "run", "session", "request", 1,
                List.of(), List.of(), List.of(), List.of(),
                "答案引用了工具证据",
                10L, null, null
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
