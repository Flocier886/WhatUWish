package com.flocier.application.agent.userinput;

import java.time.Instant;
import java.util.List;
import java.util.Map;

/** 前端可见的问题快照；不暴露 userId、toolCallId 等内部字段。 */
public record UserInputRequestDTO(
        String requestId,
        String runId,
        String sessionId,
        String kind,
        String question,
        List<Map<String, Object>> options,
        boolean allowFreeText,
        String status,
        String answerOptionId,
        String answerText,
        Instant expiresAt,
        Instant createdAt,
        Instant answeredAt,
        String resumeRequestId,
        String resumeRunId,
        List<Map<String, Object>> questions,
        List<Map<String, Object>> answers) {
}
