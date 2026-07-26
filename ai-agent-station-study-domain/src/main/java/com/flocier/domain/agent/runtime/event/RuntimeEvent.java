package com.flocier.domain.agent.runtime.event;

import java.time.Instant;
import java.util.Objects;

/** 已分配实时顺序的 Runtime Event v1。 */
public record RuntimeEvent(String schemaVersion, String eventId, long sequence,
                           RuntimeEventType eventType, Instant occurredAt,
                           String sessionId, String runId, String requestId,
                           String agentId, RuntimeEventPayload payload) {
    public static final String SCHEMA_VERSION_V1 = "v1";

    public RuntimeEvent {
        if (!SCHEMA_VERSION_V1.equals(schemaVersion)) {
            throw new IllegalArgumentException("Unsupported runtime event schema version: " + schemaVersion);
        }
        if (eventId == null || eventId.isBlank() || sequence < 1) {
            throw new IllegalArgumentException("Runtime event requires eventId and positive sequence");
        }
        Objects.requireNonNull(eventType, "eventType must not be null");
        Objects.requireNonNull(occurredAt, "occurredAt must not be null");
        Objects.requireNonNull(payload, "payload must not be null");
    }

    public boolean isTerminal() {
        return eventType == RuntimeEventType.RUN_COMPLETED || eventType == RuntimeEventType.RUN_FAILED;
    }
}
