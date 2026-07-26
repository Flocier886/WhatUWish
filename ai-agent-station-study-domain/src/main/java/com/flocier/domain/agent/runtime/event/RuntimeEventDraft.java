package com.flocier.domain.agent.runtime.event;

import java.time.Instant;
import java.util.Objects;

/**
 * 领域事实投影出的事件草稿。sequence 和 eventId 属于实时发布会话，由应用层补齐。
 */
public record RuntimeEventDraft(RuntimeEventType eventType, Instant occurredAt,
                                String sessionId, String runId, String requestId,
                                String agentId, RuntimeEventPayload payload) {
    public RuntimeEventDraft {
        Objects.requireNonNull(eventType, "eventType must not be null");
        Objects.requireNonNull(occurredAt, "occurredAt must not be null");
        Objects.requireNonNull(payload, "payload must not be null");
    }

    public boolean hasRequiredIdentity() {
        return hasText(sessionId) && hasText(runId) && hasText(requestId) && hasText(agentId);
    }

    /** 已落账事实的稳定去重键；RUN_STATUS 是瞬态信息，不参与事实去重。 */
    public String factKey() {
        if (payload instanceof LlmResponsePayload value) return eventType + ":" + value.llmInvocationId();
        if (payload instanceof ToolResultPayload value) return eventType + ":" + value.toolInvocationId();
        if (payload instanceof ArtifactCreatedPayload value) return eventType + ":" + value.artifactId();
        if (payload instanceof RunStartedPayload || payload instanceof RunCompletedPayload || payload instanceof RunFailedPayload) {
            return eventType + ":run";
        }
        return null;
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }
}
