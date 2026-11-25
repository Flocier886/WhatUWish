package com.flocier.test.eval.judge;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.flocier.test.eval.model.EvalCase;
import com.flocier.test.eval.model.EvalTrace;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

public final class HttpRubricJudge implements RubricJudge {
    private final RubricJudgeConfig config;
    private final ObjectMapper mapper;
    private final HttpClient client;

    public HttpRubricJudge(RubricJudgeConfig config, ObjectMapper mapper) {
        this.config = config;
        this.mapper = mapper;
        this.client = HttpClient.newBuilder().connectTimeout(config.timeout()).build();
    }

    @Override
    public Optional<RubricScore> score(EvalCase evalCase, EvalTrace trace) {
        if (!config.usable() || evalCase.rubric() == null) {
            return Optional.empty();
        }
        try {
            Map<String, Object> body = new LinkedHashMap<>();
            body.put("model", config.model());
            body.put("temperature", 0);
            body.put("max_tokens", 800);
            body.put("messages", List.of(
                    Map.of("role", "system", "content",
                            "你是严格的 Agent 评测裁判。只能依据用户提供的任务、答案、工具证据和 Artifact 证据评分，"
                                    + "不得使用外部知识。必须给出可核验的 evidence。"),
                    Map.of("role", "user", "content", prompt(evalCase, trace))
            ));

            HttpRequest request = HttpRequest.newBuilder(endpoint())
                    .timeout(config.timeout())
                    .header("Content-Type", "application/json")
                    .header("Authorization", "Bearer " + config.apiKey())
                    .POST(HttpRequest.BodyPublishers.ofString(
                            mapper.writeValueAsString(body), StandardCharsets.UTF_8))
                    .build();
            HttpResponse<String> response = client.send(request, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() != 200) {
                return Optional.empty();
            }
            JsonNode root = mapper.readTree(response.body());
            String content = root.path("choices").path(0).path("message").path("content").asText("");
            JsonNode parsed = mapper.readTree(extractJson(content));
            double score = parsed.path("score").asDouble(-1);
            List<String> evidence = stringList(parsed.path("evidence"));
            if (score < 0 || score > 1 || evidence.isEmpty()) {
                return Optional.empty();
            }
            return Optional.of(new RubricScore(score, evidence, parsed.path("rationale").asText("")));
        } catch (Exception exception) {
            return Optional.empty();
        }
    }

    private String prompt(EvalCase evalCase, EvalTrace trace) {
        String criteria = String.join("\n- ", evalCase.rubric().criteria());
        String tools = trace.toolCalls().stream()
                .limit(8)
                .map(call -> call.toolName() + " | " + call.status() + " | " + truncate(call.result(), 600))
                .reduce((left, right) -> left + "\n" + right)
                .orElse("(none)");
        String artifacts = trace.artifacts().stream()
                .limit(8)
                .map(artifact -> artifact.artifactId() + " | " + artifact.mime() + " | " + artifact.sha256())
                .reduce((left, right) -> left + "\n" + right)
                .orElse("(none)");
        return """
                请按下面的 rubric 对本次 Agent 运行评分。

                任务：
                %s

                评分维度：
                - %s

                最终答案：
                %s

                工具证据：
                %s

                Artifact 证据：
                %s

                只输出 JSON：
                {"score": 0.0, "evidence": ["可核验的证据"], "rationale": "简短理由"}

                score 必须在 0 到 1 之间；evidence 不能为空；没有证据时不要编造。
                """.formatted(
                taskText(evalCase),
                criteria,
                truncate(trace.finalAnswer(), 5000),
                tools,
                artifacts
        );
    }

    private String taskText(EvalCase evalCase) {
        if (!evalCase.input().turns().isEmpty()) {
            return evalCase.input().turns().stream()
                    .map(turn -> String.join("\n", turn.messages()))
                    .reduce((left, right) -> left + "\n---\n" + right)
                    .orElse("");
        }
        return String.join("\n\n", evalCase.input().messages());
    }

    private URI endpoint() {
        String base = config.baseUri().toString().replaceAll("/$", "");
        if (base.endsWith("/v1")) {
            return URI.create(base + "/chat/completions");
        }
        return URI.create(base + "/v1/chat/completions");
    }

    private String extractJson(String content) {
        int start = content.indexOf('{');
        int end = content.lastIndexOf('}');
        if (start < 0 || end <= start) {
            return content;
        }
        return content.substring(start, end + 1);
    }

    private List<String> stringList(JsonNode node) {
        if (!node.isArray()) {
            return List.of();
        }
        List<String> values = new ArrayList<>();
        for (JsonNode item : node) {
            if (item.isTextual() && !item.asText().isBlank()) {
                values.add(item.asText());
            }
        }
        return List.copyOf(values);
    }

    private String truncate(String value, int max) {
        if (value == null) {
            return "";
        }
        return value.length() <= max ? value : value.substring(0, max) + "...";
    }
}
