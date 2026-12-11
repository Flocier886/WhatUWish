package com.flocier.domain.agent.runtime.agent.react;

import org.junit.Test;

import static org.junit.Assert.assertEquals;

/** T-20261211-123：每 Run / 每用户配额占槽、释放与清理。 */
public class RunQuotaTrackerTest {

    @Test
    public void shouldAcquireAndReleasePerUserAndPerRun() {
        RunQuotaTracker quotas = new RunQuotaTracker();

        quotas.acquire("user-a", "run-a");
        quotas.acquire("user-a", "run-a");
        quotas.acquire("user-a", "run-b");

        assertEquals(3, quotas.userActive("user-a"));
        assertEquals(2, quotas.runActive("run-a"));
        assertEquals(1, quotas.runActive("run-b"));

        quotas.release("user-a", "run-a");
        assertEquals(2, quotas.userActive("user-a"));
        assertEquals(1, quotas.runActive("run-a"));

        quotas.release("user-a", "run-a");
        quotas.release("user-a", "run-b");
        assertEquals(0, quotas.userActive("user-a"));
        assertEquals(0, quotas.runActive("run-a"));
        assertEquals(0, quotas.runActive("run-b"));
    }

    @Test
    public void shouldClearAllCounts() {
        RunQuotaTracker quotas = new RunQuotaTracker();
        quotas.acquire("user-a", "run-a");
        quotas.acquire("user-b", "run-b");

        quotas.clear();

        assertEquals(0, quotas.userActive("user-a"));
        assertEquals(0, quotas.userActive("user-b"));
        assertEquals(0, quotas.runActive("run-a"));
        assertEquals(0, quotas.runActive("run-b"));
    }
}
