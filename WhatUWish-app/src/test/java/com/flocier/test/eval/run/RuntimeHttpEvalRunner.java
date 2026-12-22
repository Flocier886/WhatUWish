package com.flocier.test.eval.run;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.flocier.test.eval.assertion.EvalAssertionEngine;
import com.flocier.test.eval.judge.HttpRubricJudge;
import com.flocier.test.eval.judge.RubricJudge;
import com.flocier.test.eval.judge.RubricJudgeConfig;
import com.flocier.test.eval.model.EvalAssertionResult;
import com.flocier.test.eval.model.EvalCase;
import com.flocier.test.eval.model.EvalEnvironmentCheck;
import com.flocier.test.eval.model.EvalLifecycleStatus;
import com.flocier.test.eval.model.EvalRunResult;
import com.flocier.test.eval.model.EvalTrace;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.Stream;

public final class RuntimeHttpEvalRunner {
    private final RuntimeEvalConfig config;
    private final Path evaluationRoot;
    private final ObjectMapper mapper;
    private final HttpClient client;
    private final EvalAssertionEngine assertionEngine;
    private final EnvironmentProbe environmentProbe;
    private final RubricJudge rubricJudge;

    public RuntimeHttpEvalRunner(RuntimeEvalConfig config, Path evaluationRoot) {
        this(config, evaluationRoot, new ObjectMapper());
    }

    public RuntimeHttpEvalRunner(RuntimeEvalConfig config, Path evaluationRoot, ObjectMapper mapper) {
        this(config, evaluationRoot, mapper, EnvironmentProbeConfig.fromSystemProperties(),
                new HttpRubricJudge(RubricJudgeConfig.fromSystemProperties(), mapper));
    }

    public RuntimeHttpEvalRunner(
            RuntimeEvalConfig config,
            Path evaluationRoot,
            ObjectMapper mapper,
            EnvironmentProbeConfig probeConfig
    ) {
        this(config, evaluationRoot, mapper, probeConfig,
                new HttpRubricJudge(RubricJudgeConfig.fromSystemProperties(), mapper));
    }

    public RuntimeHttpEvalRunner(
            RuntimeEvalConfig config,
            Path evaluationRoot,
            ObjectMapper mapper,
            EnvironmentProbeConfig probeConfig,
            RubricJudge rubricJudge
    ) {
        this.config = config;
        this.evaluationRoot = evaluationRoot.toAbsolutePath().normalize();
        this.mapper = mapper;
        this.client = HttpClient.newBuilder().connectTimeout(config.connectTimeout()).build();
        this.assertionEngine = new EvalAssertionEngine(mapper);
        this.environmentProbe = new EnvironmentProbe(probeConfig, mapper);
        this.rubricJudge = rubricJudge;
    }

    public List<EvalRunResult> run(List<EvalCase> cases) {
        List<EvalRunResult> results = new ArrayList<>();
        for (EvalCase evalCase : cases) {
            results.add(runOne(evalCase));
        }
        return List.copyOf(results);
    }

    public EvalRunResult runOne(EvalCase evalCase) {
        long startedAt = System.currentTimeMillis();
        if (evalCase.status() == EvalLifecycleStatus.PLANNED && !config.runPlanned()) {
            return withoutTrace(evalCase, EvalRunResult.Outcome.PLANNED, "planned", startedAt, null);
        }
        if (evalCase.status() == EvalLifecycleStatus.RETIRED) {
            return withoutTrace(evalCase, EvalRunResult.Outcome.RETIRED, "retired", startedAt, null);
        }

        EnvironmentProbeResult preflight = environmentProbe.probe(evalCase, config.baseUri(), config.agentId());
        if (!preflight.ok()) {
            return withoutTrace(evalCase, EvalRunResult.Outcome.BLOCKED,
                    "environment-missing: " + preflight.reason(), startedAt, preflight);
        }

        try {
            List<EvalTrace.EvalRun> runs = new ArrayList<>();
            String lastSessionId;
            if (!evalCase.input().sessions().isEmpty()) {
                lastSessionId = null;
                for (EvalCase.EvalSession session : evalCase.input().sessions()) {
                    String sessionId = createSession();
                    lastSessionId = sessionId;
                    for (EvalCase.EvalTurn turn : session.turns()) {
                        List<String> fileIds = uploadAttachments(turn.attachments(), sessionId);
                        runs.add(executeAndCapture(
                                evalCase,
                                session.sessionKey(),
                                sessionId,
                                fileIds,
                                preflight.agentId(),
                                turn.messages()
                        ));
                    }
                }
            } else {
                String sessionId = createSession();
                lastSessionId = sessionId;
                if (evalCase.input().turns().isEmpty()) {
                    List<String> fileIds = uploadAttachments(evalCase.input().attachments(), sessionId);
                    runs.add(executeAndCapture(
                            evalCase,
                            "default",
                            sessionId,
                            fileIds,
                            preflight.agentId(),
                            evalCase.input().messages()
                    ));
                } else {
                    for (EvalCase.EvalTurn turn : evalCase.input().turns()) {
                        List<String> fileIds = uploadAttachments(turn.attachments(), sessionId);
                        runs.add(executeAndCapture(
                                evalCase,
                                "default",
                                sessionId,
                                fileIds,
                                preflight.agentId(),
                                turn.messages()
                        ));
                    }
                }
            }
            EvalTrace.EvalRun last = runs.get(runs.size() - 1);
            EvalTrace trace = new EvalTrace(
                    last.runId(),
                    lastSessionId,
                    last.requestId(),
                    last.stepCount(),
                    last.liveEvents(),
                    last.replayEvents(),
                    last.toolCalls(),
                    last.artifacts(),
                    last.finalAnswer(),
                    last.durationMs(),
                    null,
                    null,
                    runs
            );
            RubricJudge.RubricScore rubricScore = rubricJudge.score(evalCase, trace).orElse(null);
            Double qualityScore = rubricScore == null ? null : rubricScore.score();
            List<EvalAssertionResult> assertions = assertionEngine.evaluate(evalCase, trace, qualityScore);
            EvalRunResult.Outcome outcome = outcomeOf(evalCase, assertions);
            String failureCategory = FailureClassifier.classify(outcome, assertions);
            String failureReason = outcome == EvalRunResult.Outcome.FAILED
                    ? firstFailure(assertions)
                    : null;
            return result(evalCase, outcome, assertions, rubricScore, trace, failureCategory, failureReason,
                    startedAt, preflight);
        } catch (Exception exception) {
            return withoutTrace(evalCase, EvalRunResult.Outcome.ERROR,
                    exception.getClass().getSimpleName() + ": " + exception.getMessage(), startedAt, null);
        }
    }

    private String createSession() throws IOException, InterruptedException {
        HttpRequest request = EvalAuth.apply(HttpRequest.newBuilder(uri("/api/v1/conversation-files/sessions")))
                .POST(HttpRequest.BodyPublishers.noBody())
                .build();
        HttpResponse<String> response = client.send(request, HttpResponse.BodyHandlers.ofString());
        if (response.statusCode() != 200) {
            throw new IllegalStateException("create session HTTP " + response.statusCode());
        }
        String sessionId = mapper.readTree(response.body()).path("data").path("sessionId").asText();
        if (sessionId == null || sessionId.isBlank()) {
            throw new IllegalStateException("create session returned empty sessionId");
        }
        return sessionId;
    }

    private List<String> uploadAttachments(List<String> attachments, String sessionId)
            throws IOException, InterruptedException {
        List<String> fileIds = new ArrayList<>();
        for (String relativePath : attachments) {
            Path file = evaluationRoot.resolve(relativePath).normalize();
            if (!Files.isRegularFile(file)) {
                throw new IllegalStateException("fixture not found: " + relativePath);
            }
            String boundary = "----EvalBoundary" + UUID.randomUUID();
            byte[] multipart = multipartBody(boundary, file);
            HttpRequest request = EvalAuth.apply(HttpRequest.newBuilder(
                            uri("/api/v1/conversation-files/sessions/" + sessionId + "/files")))
                    .header("Content-Type", "multipart/form-data; boundary=" + boundary)
                    .POST(HttpRequest.BodyPublishers.ofByteArray(multipart))
                    .build();
            HttpResponse<String> response = client.send(request, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() != 200) {
                throw new IllegalStateException("upload " + relativePath + " HTTP " + response.statusCode());
            }
            String fileId = mapper.readTree(response.body()).path("data").path("fileId").asText();
            if (fileId == null || fileId.isBlank()) {
                throw new IllegalStateException("upload " + relativePath + " returned empty fileId");
            }
            fileIds.add(fileId);
        }
        return List.copyOf(fileIds);
    }

    private RunCapture executeRun(
            EvalCase evalCase,
            String sessionId,
            List<String> fileIds,
            String agentId,
            List<String> messages
    ) throws IOException, InterruptedException {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("aiAgentId", agentId);
        body.put("message", String.join("\n\n", messages));
        body.put("sessionId", sessionId);
        body.put("maxStep", evalCase.constraints().maxSteps());
        if (!fileIds.isEmpty()) {
            body.put("fileIds", fileIds);
        }

        HttpRequest request = EvalAuth.apply(HttpRequest.newBuilder(uri("/api/v1/runtime-events/run")))
                .header("Content-Type", "application/json")
                .header("Accept", "text/event-stream")
                .timeout(config.runTimeout())
                .POST(HttpRequest.BodyPublishers.ofString(mapper.writeValueAsString(body)))
                .build();

        long startedAt = System.currentTimeMillis();
        HttpResponse<Stream<String>> response = client.send(request, HttpResponse.BodyHandlers.ofLines());
        if (response.statusCode() != 200) {
            throw new IllegalStateException("runtime run HTTP " + response.statusCode());
        }

        String[] runId = {response.headers().firstValue("X-Run-Id").orElse(null)};
        String[] requestId = {response.headers().firstValue("X-Request-Id").orElse(null)};
        List<EvalTrace.EvalEvent> liveEvents = new ArrayList<>();
        List<EvalTrace.EvalToolCall> toolCalls = new ArrayList<>();
        Integer[] stepCount = {null};
        String[] finalAnswer = {""};
        boolean[] terminal = {false};

        StringBuilder data = new StringBuilder();
        try (Stream<String> lines = response.body()) {
            Iterator<String> iterator = lines.iterator();
            while (iterator.hasNext()) {
                String line = iterator.next();
                if (line == null) {
                    continue;
                }
                if (line.isEmpty()) {
                    if (data.length() > 0) {
                        JsonNode node = mapper.readTree(data.toString());
                        data.setLength(0);
                        if (runId[0] == null && node.hasNonNull("runId")) {
                            runId[0] = node.get("runId").asText();
                        }
                        if (requestId[0] == null && node.hasNonNull("requestId")) {
                            requestId[0] = node.get("requestId").asText();
                        }
                        EvalTrace.EvalEvent event = toEvent(node);
                        liveEvents.add(event);
                        stepCount[0] = max(stepCount[0], stepNo(node.path("payload")));
                        if ("TOOL_STARTED".equals(event.type()) || "TOOL_RESULT".equals(event.type())) {
                            upsertToolCall(toolCalls, event);
                        }
                        if ("RUN_COMPLETED".equals(event.type())) {
                            finalAnswer[0] = text(node.path("payload"), "summary");
                            terminal[0] = true;
                        } else if ("RUN_FAILED".equals(event.type())) {
                            finalAnswer[0] = text(node.path("payload"), "errorMessage");
                            terminal[0] = true;
                        } else if ("RUN_WAITING_USER_INPUT".equals(event.type())) {
                            terminal[0] = true;
                        }
                    }
                    if (terminal[0]) {
                        break;
                    }
                    continue;
                }
                String trimmed = line.trim();
                if (trimmed.startsWith("data:")) {
                    data.append(trimmed.substring(5).trim());
                }
            }
        }

        if (!terminal[0]) {
            throw new IllegalStateException("SSE stream ended without terminal event");
        }
        if (runId[0] == null || runId[0].isBlank()) {
            throw new IllegalStateException("runtime run did not provide runId");
        }
        return new RunCapture(
                runId[0],
                requestId[0],
                List.copyOf(liveEvents),
                List.copyOf(toolCalls),
                finalAnswer[0],
                stepCount[0],
                System.currentTimeMillis() - startedAt
        );
    }

    private EvalTrace.EvalRun executeAndCapture(
            EvalCase evalCase,
            String sessionKey,
            String sessionId,
            List<String> fileIds,
            String agentId,
            List<String> messages
    ) throws IOException, InterruptedException {
        RunCapture capture = executeRun(evalCase, sessionId, fileIds, agentId, messages);
        List<EvalTrace.EvalEvent> replayEvents = fetchReplay(capture.runId());
        List<EvalTrace.EvalArtifact> artifacts = resolveArtifacts(capture.runId(), capture.liveEvents());
        return new EvalTrace.EvalRun(
                capture.runId(),
                sessionId,
                capture.requestId(),
                capture.stepCount(),
                capture.liveEvents(),
                replayEvents,
                capture.toolCalls(),
                artifacts,
                capture.finalAnswer(),
                capture.durationMs(),
                sessionKey
        );
    }

    private List<EvalTrace.EvalEvent> fetchReplay(String runId) throws IOException, InterruptedException {
        HttpResponse<String> response = client.send(
                get("/api/v1/runtime-events/runs/" + runId),
                HttpResponse.BodyHandlers.ofString()
        );
        if (response.statusCode() == 404) {
            return List.of();
        }
        if (response.statusCode() != 200) {
            throw new IllegalStateException("replay HTTP " + response.statusCode());
        }
        JsonNode events = mapper.readTree(response.body()).path("data").path("events");
        List<EvalTrace.EvalEvent> replayEvents = new ArrayList<>();
        if (events.isArray()) {
            for (JsonNode event : events) {
                replayEvents.add(toEvent(event));
            }
        }
        return List.copyOf(replayEvents);
    }

    private List<EvalTrace.EvalArtifact> resolveArtifacts(
            String runId,
            List<EvalTrace.EvalEvent> liveEvents
    ) {
        Map<String, EvalTrace.EvalArtifact> artifacts = new LinkedHashMap<>();
        for (EvalTrace.EvalEvent event : liveEvents) {
            if (!"ARTIFACT_CREATED".equals(event.type())) {
                continue;
            }
            Map<String, Object> payload = event.payload();
            String artifactId = str(payload, "artifactId");
            if (artifactId == null || artifactId.isBlank()) {
                continue;
            }
            String mime = str(payload, "mimeType");
            Long size = longOrNull(payload, "size");
            String previewKind = previewKind(payload.get("preview"));
            boolean downloadSupported = Boolean.TRUE.equals(payload.get("downloadSupported"));
            String sha256 = null;
            boolean downloadable = false;
            if (downloadSupported) {
                byte[] bytes = downloadArtifact(runId, artifactId);
                if (bytes != null) {
                    sha256 = sha256(bytes);
                    downloadable = true;
                }
            }
            artifacts.put(artifactId, new EvalTrace.EvalArtifact(
                    artifactId, mime, size, sha256, previewKind, downloadable
            ));
        }
        return List.copyOf(artifacts.values());
    }

    private byte[] downloadArtifact(String runId, String artifactId) {
        try {
            HttpResponse<byte[]> response = client.send(
                    get("/api/v1/artifacts/runs/" + runId + "/" + artifactId + "/download"),
                    HttpResponse.BodyHandlers.ofByteArray()
            );
            return response.statusCode() == 200 ? response.body() : null;
        } catch (Exception exception) {
            return null;
        }
    }

    private EvalTrace.EvalEvent toEvent(JsonNode node) {
        String type = node.path("eventType").asText(null);
        int sequence = node.path("sequence").asInt(0);
        JsonNode payloadNode = node.path("payload");
        Map<String, Object> payload = payloadNode.isObject()
                ? mapper.convertValue(payloadNode, new TypeReference<Map<String, Object>>() { })
                : Map.of();
        return new EvalTrace.EvalEvent(
                type,
                sequence,
                str(payload, "toolInvocationId"),
                str(payload, "toolCallId"),
                intOrNull(payload, "dispatchOrder"),
                payload
        );
    }

    private void upsertToolCall(List<EvalTrace.EvalToolCall> toolCalls, EvalTrace.EvalEvent event) {
        String key = firstNonBlank(event.toolInvocationId(), event.toolCallId());
        if (key == null) {
            return;
        }
        String toolName = str(event.payload(), "toolName");
        String status = str(event.payload(), "status");
        String observation = str(event.payload(), "observation");
        String errorCode = str(event.payload(), "errorCode");
        String argumentsSummary = str(event.payload(), "argumentsSummary");
        Map<String, Object> arguments = argumentsSummary == null
                ? Map.of()
                : Map.of("summary", argumentsSummary);

        for (int index = 0; index < toolCalls.size(); index++) {
            EvalTrace.EvalToolCall existing = toolCalls.get(index);
            String existingKey = firstNonBlank(existing.toolInvocationId(), existing.toolCallId());
            if (key.equals(existingKey)) {
                toolCalls.set(index, new EvalTrace.EvalToolCall(
                        firstNonBlank(toolName, existing.toolName()),
                        firstNonBlank(existing.toolInvocationId(), event.toolInvocationId()),
                        firstNonBlank(existing.toolCallId(), event.toolCallId()),
                        existing.dispatchOrder() == null ? event.dispatchOrder() : existing.dispatchOrder(),
                        firstNonBlank(status, existing.status()),
                        existing.arguments().isEmpty() ? arguments : existing.arguments(),
                        firstNonBlank(observation, existing.result()),
                        existing.durationMs(),
                        firstNonBlank(errorCode, existing.errorCode())
                ));
                return;
            }
        }

        toolCalls.add(new EvalTrace.EvalToolCall(
                toolName,
                event.toolInvocationId(),
                event.toolCallId(),
                event.dispatchOrder(),
                status,
                arguments,
                observation,
                null,
                errorCode
        ));
    }

    private EvalRunResult.Outcome outcomeOf(EvalCase evalCase, List<EvalAssertionResult> assertions) {
        boolean failed = assertions.stream()
                .anyMatch(assertion -> assertion.status() == EvalAssertionResult.Status.FAILED);
        boolean unverified = assertions.stream()
                .anyMatch(assertion -> assertion.status() == EvalAssertionResult.Status.UNVERIFIED);
        if (failed && evalCase.status() == EvalLifecycleStatus.EXPECTED_FAIL) {
            return EvalRunResult.Outcome.EXPECTED_FAIL;
        }
        if (failed) {
            return EvalRunResult.Outcome.FAILED;
        }
        if (unverified) {
            return EvalRunResult.Outcome.PASSED_WITH_UNVERIFIED;
        }
        return EvalRunResult.Outcome.PASSED;
    }

    private EvalRunResult result(
            EvalCase evalCase,
            EvalRunResult.Outcome outcome,
            List<EvalAssertionResult> assertions,
            RubricJudge.RubricScore rubricScore,
            EvalTrace trace,
            String failureCategory,
            String failureReason,
            long startedAt,
            EnvironmentProbeResult preflight
    ) {
        return new EvalRunResult(
                evalCase.caseId(),
                evalCase.suite(),
                evalCase.capability(),
                evalCase.priority(),
                evalCase.status(),
                outcome,
                assertions,
                rubricScore == null ? null : rubricScore.score(),
                trace,
                failureCategory,
                failureReason,
                config.fingerprint(),
                config.gitSha(),
                config.model(),
                "unknown",
                config.suiteVersion(),
                startedAt,
                System.currentTimeMillis(),
                rubricScore == null ? List.of() : rubricScore.evidence(),
                rubricScore == null ? null : rubricScore.rationale(),
                environmentChecks(preflight),
                preflight == null ? null : preflight.reason(),
                evalCase.provenance()
        );
    }

    private EvalRunResult withoutTrace(
            EvalCase evalCase,
            EvalRunResult.Outcome outcome,
            String reason,
            long startedAt,
            EnvironmentProbeResult preflight
    ) {
        return result(evalCase, outcome, List.of(), null, null,
                FailureClassifier.classify(outcome, List.of()),
                reason, startedAt, preflight);
    }

    private List<EvalEnvironmentCheck> environmentChecks(EnvironmentProbeResult preflight) {
        if (preflight == null) {
            return List.of();
        }
        return preflight.checks().stream()
                .map(check -> new EvalEnvironmentCheck(
                        check.name(),
                        EvalEnvironmentCheck.Status.valueOf(check.status().name()),
                        check.detail()))
                .toList();
    }

    private HttpRequest get(String path) {
        return EvalAuth.apply(HttpRequest.newBuilder(uri(path))).GET().build();
    }

    private URI uri(String path) {
        return URI.create(config.baseUri().toString().replaceAll("/$", "") + path);
    }

    private byte[] multipartBody(String boundary, Path file) throws IOException {
        String fileName = file.getFileName().toString();
        String contentType = Optional.ofNullable(Files.probeContentType(file))
                .orElse("application/octet-stream");
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        output.write(("--" + boundary + "\r\n").getBytes(StandardCharsets.UTF_8));
        output.write(("Content-Disposition: form-data; name=\"file\"; filename=\""
                + fileName + "\"\r\n").getBytes(StandardCharsets.UTF_8));
        output.write(("Content-Type: " + contentType + "\r\n\r\n").getBytes(StandardCharsets.UTF_8));
        output.write(Files.readAllBytes(file));
        output.write(("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));
        return output.toByteArray();
    }

    private String previewKind(Object preview) {
        if (!(preview instanceof Map<?, ?> map)) {
            return null;
        }
        Object kind = map.get("kind");
        Object schemaVersion = map.get("schemaVersion");
        if (kind == null || schemaVersion == null) {
            return null;
        }
        return kind + "/" + schemaVersion;
    }

    private String sha256(byte[] bytes) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(digest.digest(bytes));
        } catch (Exception exception) {
            return null;
        }
    }

    private Integer stepNo(JsonNode payload) {
        if (payload == null || !payload.hasNonNull("stepNo")) {
            return null;
        }
        return payload.get("stepNo").asInt();
    }

    private Integer max(Integer left, Integer right) {
        if (left == null) {
            return right;
        }
        if (right == null) {
            return left;
        }
        return Math.max(left, right);
    }

    private String firstFailure(List<EvalAssertionResult> assertions) {
        return assertions.stream()
                .filter(assertion -> assertion.status() == EvalAssertionResult.Status.FAILED)
                .findFirst()
                .map(assertion -> assertion.type() + ": " + assertion.message())
                .orElse(null);
    }

    private String text(JsonNode node, String field) {
        if (node == null || !node.hasNonNull(field)) {
            return "";
        }
        return node.get(field).asText("");
    }

    private String str(Map<String, Object> map, String key) {
        Object value = map.get(key);
        return value == null ? null : String.valueOf(value);
    }

    private Long longOrNull(Map<String, Object> map, String key) {
        Object value = map.get(key);
        if (value instanceof Number number) {
            return number.longValue();
        }
        if (value instanceof String text && !text.isBlank()) {
            try {
                return Long.parseLong(text);
            } catch (NumberFormatException ignored) {
                return null;
            }
        }
        return null;
    }

    private Integer intOrNull(Map<String, Object> map, String key) {
        Object value = map.get(key);
        if (value instanceof Number number) {
            return number.intValue();
        }
        if (value instanceof String text && !text.isBlank()) {
            try {
                return Integer.parseInt(text);
            } catch (NumberFormatException ignored) {
                return null;
            }
        }
        return null;
    }

    private String firstNonBlank(String first, String second) {
        if (first != null && !first.isBlank()) {
            return first;
        }
        return second;
    }

    private record RunCapture(
            String runId,
            String requestId,
            List<EvalTrace.EvalEvent> liveEvents,
            List<EvalTrace.EvalToolCall> toolCalls,
            String finalAnswer,
            Integer stepCount,
            long durationMs
    ) {
    }
}
