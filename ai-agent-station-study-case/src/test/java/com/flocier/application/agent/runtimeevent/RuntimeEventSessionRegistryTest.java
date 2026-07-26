package com.flocier.application.agent.runtimeevent;

import com.flocier.domain.agent.runtime.event.RunCompletedPayload;
import com.flocier.domain.agent.runtime.event.RunStartedPayload;
import com.flocier.domain.agent.runtime.event.RunStatusPayload;
import com.flocier.domain.agent.runtime.event.RuntimeEvent;
import com.flocier.domain.agent.runtime.event.RuntimeEventDraft;
import com.flocier.domain.agent.runtime.event.RuntimeEventPayload;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import com.flocier.domain.agent.runtime.event.ArtifactCreatedPayload;
import com.flocier.domain.agent.runtime.event.RuntimeEventMapper;
import com.flocier.domain.ledger.model.entity.ArtifactLedgerEntity;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;

class RuntimeEventSessionRegistryTest {

    @Test
    void assignsSequenceDeduplicatesFactsAndProtectsTerminalState() {
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeEventScope scope = new RuntimeEventScope("session", "run", "request", "agent");
        List<RuntimeEvent> events = new ArrayList<>();
        registry.subscribe(scope, new RuntimeEventSubscriber() {
            @Override public void onEvent(RuntimeEvent event) { throw new IllegalStateException("simulated subscriber failure"); }
        });
        registry.subscribe(scope, new RuntimeEventSubscriber() {
            @Override public void onEvent(RuntimeEvent event) { events.add(event); }
        });

        registry.publish(draft(scope, RuntimeEventType.RUN_STARTED, new RunStartedPayload("RUNNING", "task")));
        registry.publish(draft(scope, RuntimeEventType.RUN_STARTED, new RunStartedPayload("RUNNING", "task")));
        registry.publish(draft(scope, RuntimeEventType.RUN_STATUS, new RunStatusPayload("RUNNING", "working")));
        registry.publish(draft(scope, RuntimeEventType.RUN_COMPLETED, new RunCompletedPayload("COMPLETED", "done", List.of(), null)));
        registry.publish(draft(scope, RuntimeEventType.RUN_STATUS, new RunStatusPayload("RUNNING", "late")));

        assertEquals(3, events.size());
        assertEquals(1L, events.get(0).sequence());
        assertEquals(RuntimeEvent.SCHEMA_VERSION_V1, events.get(0).schemaVersion());
        assertEquals(2L, events.get(1).sequence());
        assertEquals(3L, events.get(2).sequence());
        assertEquals(RuntimeEventType.RUN_COMPLETED, events.get(2).eventType());
    }

    @Test
    void mapsArtifactWithWhitelistOnly() {
        ArtifactLedgerEntity artifact = ArtifactLedgerEntity.builder()
                .artifactId("artifact-1").runId("run").sessionId("session").requestId("request")
                .artifactName("report.pdf").artifactType("file").sourceId("artifact:report")
                .visibility("visible").storageRef("internal/path").storageKey("secret-key")
                .downloadUrl("https://example.test/download").previewUrl("https://example.test/preview")
                .contentSummary("safe summary").createdAt(Instant.now()).build();

        ArtifactCreatedPayload payload = (ArtifactCreatedPayload) new RuntimeEventMapper()
                .artifactCreated(artifact, "agent").payload();

        String serialized = com.alibaba.fastjson.JSON.toJSONString(payload);
        assertEquals("artifact-1", payload.artifactId());
        assertEquals("VISIBLE", payload.visibility());
        assertFalse(serialized.contains("storageRef"));
        assertFalse(serialized.contains("storageKey"));
        assertFalse(serialized.contains("downloadUrl"));
        assertFalse(serialized.contains("previewUrl"));
    }

    private RuntimeEventDraft draft(RuntimeEventScope scope, RuntimeEventType type, RuntimeEventPayload payload) {
        return new RuntimeEventDraft(type, Instant.now(), scope.sessionId(), scope.runId(), scope.requestId(), scope.agentId(), payload);
    }
}
