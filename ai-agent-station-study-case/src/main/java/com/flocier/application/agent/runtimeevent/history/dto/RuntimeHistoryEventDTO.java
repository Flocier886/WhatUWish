package com.flocier.application.agent.runtimeevent.history.dto;

import java.time.Instant;

/** Runtime Event v1 的历史 HTTP 展示副本，不暴露领域内部回放时间线。 */
public record RuntimeHistoryEventDTO(String schemaVersion, String eventId, long sequence,
                                     String eventType, Instant occurredAt, String sessionId,
                                     String runId, String requestId, String agentId, Object payload) {
}
