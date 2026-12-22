package com.flocier.test.eval.model;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@JsonIgnoreProperties(ignoreUnknown = true)
public record EvalTrace(
        String runId,
        String sessionId,
        String requestId,
        Integer stepCount,
        List<EvalEvent> liveEvents,
        List<EvalEvent> replayEvents,
        List<EvalToolCall> toolCalls,
        List<EvalArtifact> artifacts,
        String finalAnswer,
        Long durationMs,
        Long promptTokens,
        Long completionTokens,
        List<EvalRun> runs
) {
    public EvalTrace {
        liveEvents = liveEvents == null ? List.of() : List.copyOf(liveEvents);
        replayEvents = replayEvents == null ? List.of() : List.copyOf(replayEvents);
        toolCalls = toolCalls == null ? List.of() : List.copyOf(toolCalls);
        artifacts = artifacts == null ? List.of() : List.copyOf(artifacts);
        runs = runs == null ? List.of() : List.copyOf(runs);
    }

    public EvalTrace(
            String runId,
            String sessionId,
            String requestId,
            Integer stepCount,
            List<EvalEvent> liveEvents,
            List<EvalEvent> replayEvents,
            List<EvalToolCall> toolCalls,
            List<EvalArtifact> artifacts,
            String finalAnswer,
            Long durationMs,
            Long promptTokens,
            Long completionTokens
    ) {
        this(runId, sessionId, requestId, stepCount, liveEvents, replayEvents, toolCalls, artifacts,
                finalAnswer, durationMs, promptTokens, completionTokens, List.of());
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record EvalEvent(
            String type,
            Integer sequence,
            String toolInvocationId,
            String toolCallId,
            Integer dispatchOrder,
            Map<String, Object> payload
    ) {
        public EvalEvent {
            payload = payload == null
                    ? Map.of()
                    : Collections.unmodifiableMap(new LinkedHashMap<>(payload));
        }
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record EvalToolCall(
            String toolName,
            String toolInvocationId,
            String toolCallId,
            Integer dispatchOrder,
            String status,
            Map<String, Object> arguments,
            String result,
            Long durationMs,
            String errorCode
    ) {
        public EvalToolCall(String toolName,
                            String toolInvocationId,
                            String toolCallId,
                            Integer dispatchOrder,
                            String status,
                            Map<String, Object> arguments,
                            String result,
                            Long durationMs) {
            this(toolName, toolInvocationId, toolCallId, dispatchOrder, status, arguments, result, durationMs, null);
        }

        public EvalToolCall {
            arguments = arguments == null
                    ? Map.of()
                    : Collections.unmodifiableMap(new LinkedHashMap<>(arguments));
        }
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record EvalArtifact(
            String artifactId,
            String mime,
            Long size,
            String sha256,
            String previewKind,
            Boolean downloadable
    ) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record EvalRun(
            String runId,
            String sessionId,
            String requestId,
            Integer stepCount,
            List<EvalEvent> liveEvents,
            List<EvalEvent> replayEvents,
            List<EvalToolCall> toolCalls,
            List<EvalArtifact> artifacts,
            String finalAnswer,
            Long durationMs,
            String sessionKey
    ) {
        public EvalRun(
                String runId,
                String sessionId,
                String requestId,
                Integer stepCount,
                List<EvalEvent> liveEvents,
                List<EvalEvent> replayEvents,
                List<EvalToolCall> toolCalls,
                List<EvalArtifact> artifacts,
                String finalAnswer,
                Long durationMs
        ) {
            this(runId, sessionId, requestId, stepCount, liveEvents, replayEvents, toolCalls, artifacts,
                    finalAnswer, durationMs, null);
        }

        public EvalRun {
            liveEvents = liveEvents == null ? List.of() : List.copyOf(liveEvents);
            replayEvents = replayEvents == null ? List.of() : List.copyOf(replayEvents);
            toolCalls = toolCalls == null ? List.of() : List.copyOf(toolCalls);
            artifacts = artifacts == null ? List.of() : List.copyOf(artifacts);
        }
    }
}
