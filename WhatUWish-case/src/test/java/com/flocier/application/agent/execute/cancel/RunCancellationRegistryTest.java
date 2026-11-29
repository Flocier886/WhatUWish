package com.flocier.application.agent.execute.cancel;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertFalse;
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
}
