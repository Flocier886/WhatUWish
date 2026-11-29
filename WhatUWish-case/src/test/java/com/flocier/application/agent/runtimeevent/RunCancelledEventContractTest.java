package com.flocier.application.agent.runtimeevent;

import com.flocier.domain.agent.runtime.event.RunCancelledPayload;
import com.flocier.domain.agent.runtime.event.RuntimeEvent;
import com.flocier.domain.agent.runtime.event.RuntimeEventDraft;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import org.junit.jupiter.api.Test;

import java.time.Instant;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** RUN_CANCELLED 是单一 run 级终态事实，重复取消由 factKey 去重。 */
class RunCancelledEventContractTest {

    @Test
    void cancelledEventIsTerminalAndRunScopedForDeduplication() {
        RuntimeEventDraft first = draft();
        RuntimeEventDraft duplicate = draft();

        assertEquals("RUN_CANCELLED:run", first.factKey());
        assertEquals(first.factKey(), duplicate.factKey());
        assertTrue(event().isTerminal());
    }

    @Test
    void cancelledPayloadKeepsControlledStatusAndMessage() {
        RunCancelledPayload payload = (RunCancelledPayload) draft().getPayload();

        assertEquals("CANCELLED", payload.getStatus());
        assertEquals("用户已停止运行", payload.getMessage());
    }

    private RuntimeEventDraft draft() {
        return new RuntimeEventDraft(RuntimeEventType.RUN_CANCELLED, Instant.EPOCH, "session-1", "run-1",
                "request-1", "react-runtime", new RunCancelledPayload("CANCELLED", "用户已停止运行"));
    }

    private RuntimeEvent event() {
        return new RuntimeEvent(RuntimeEvent.SCHEMA_VERSION_V1, "event-1", 1, RuntimeEventType.RUN_CANCELLED,
                Instant.EPOCH, "session-1", "run-1", "request-1", "react-runtime",
                new RunCancelledPayload("CANCELLED", "用户已停止运行"));
    }
}
