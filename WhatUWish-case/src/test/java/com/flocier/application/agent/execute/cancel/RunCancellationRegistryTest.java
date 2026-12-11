package com.flocier.application.agent.execute.cancel;

import com.flocier.types.exception.ConcurrentRunException;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** 登记表以 runId 隔离句柄，并在 worker 结束后注销。 */
class RunCancellationRegistryTest {

    private final RunCancellationRegistry registry = new RunCancellationRegistry();

    @Test
    void registerReusesHandleAndRemoveDropsToken() {
        RunCancellationHandle first = registry.register("run-1");
        RunCancellationHandle second = registry.register("run-1");

        assertTrue(first == second);
        assertTrue(registry.find("run-1").isPresent());
        registry.remove("run-1");
        assertFalse(registry.find("run-1").isPresent());
        assertFalse(registry.requestCancel("run-1"));
    }

    @Test
    void cancelCompletionRaceKeepsFirstTerminalState() {
        registry.register("run-1");
        registry.acknowledgeTerminal("run-1", "COMPLETED");

        assertFalse(registry.requestCancel("run-1"));
        registry.acknowledgeTerminal("run-1", "CANCELLED");

        RunCancellationHandle handle = registry.find("run-1").orElseThrow();
        assertTrue(!handle.isCancelled());
        assertTrue("COMPLETED".equals(handle.getTerminalStatus()));
    }

    @Test
    void firstRunInSessionIsAccepted() {
        RunCancellationHandle handle = registry.register("run-1", "session-1");

        assertTrue(registry.find("run-1").isPresent());
        assertEquals("run-1", handle.getRunId());
    }

    @Test
    void secondLiveRunInSameSessionIsRejectedWithConflict() {
        registry.register("run-1", "session-1");

        ConcurrentRunException error = assertThrows(ConcurrentRunException.class,
                () -> registry.register("run-2", "session-1"));

        assertEquals("RUN_IN_PROGRESS", error.getCode());
        assertEquals("run-1", error.getActiveRunId());
        assertEquals("session-1", error.getActiveSessionId());
        assertFalse(registry.find("run-2").isPresent());
    }

    @Test
    void sameRunIdRegistrationIsIdempotentWithSessionGate() {
        registry.register("run-1", "session-1");

        assertDoesNotThrow(() -> registry.register("run-1", "session-1"));
        assertEquals("run-1", registry.find("run-1").orElseThrow().getRunId());
    }

    @Test
    void terminalStateReleasesSessionGate() {
        registry.register("run-1", "session-1");
        registry.acknowledgeTerminal("run-1", "COMPLETED");

        assertDoesNotThrow(() -> registry.register("run-2", "session-1"));
    }

    @Test
    void dispatchFailureReleaseReopensSessionGate() {
        // 派发失败时调用方 remove(runId)，会话门必须一并释放。
        registry.register("run-1", "session-1");
        registry.remove("run-1");

        assertDoesNotThrow(() -> registry.register("run-2", "session-1"));
    }

    @Test
    void differentSessionsMayRunConcurrently() {
        registry.register("run-1", "session-1");

        assertDoesNotThrow(() -> registry.register("run-2", "session-2"));
    }

    @Test
    void legacyRegisterWithoutSessionDoesNotOccupySessionGate() {
        registry.register("run-1");

        assertDoesNotThrow(() -> registry.register("run-2", "session-1"));
    }

    @Test
    void activeRunLookupBySessionIsReadOnlyAndFollowsLifecycle() {
        assertTrue(registry.findActiveRunIdBySession("session-1").isEmpty());

        registry.register("run-1", "session-1");
        assertEquals("run-1", registry.findActiveRunIdBySession("session-1").orElseThrow());
        assertTrue(registry.find("run-1").isPresent(), "只读查询不得注销句柄");

        registry.acknowledgeTerminal("run-1", "COMPLETED");
        assertTrue(registry.findActiveRunIdBySession("session-1").isEmpty());
    }
}
