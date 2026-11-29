package com.flocier.application.agent.execute.cancel;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** 取消句柄状态机：首个取消受理、首个终态生效、完成竞争不被覆盖。 */
class RunCancellationHandleTest {

    @Test
    void requestCancelOnlyWinsOnceAndExposesCancellation() {
        RunCancellationHandle handle = new RunCancellationHandle("run-1");

        assertEquals(RunCancellationHandle.State.RUNNING, handle.getState());
        assertFalse(handle.isCancelled());
        assertTrue(handle.requestCancel());
        assertEquals(RunCancellationHandle.State.CANCELLING, handle.getState());
        assertTrue(handle.isCancelled());
        assertFalse(handle.requestCancel());
    }

    @Test
    void acknowledgedCancellationIsTerminalAndIgnoresLaterStatus() {
        RunCancellationHandle handle = new RunCancellationHandle("run-1");
        handle.requestCancel();

        assertTrue(handle.acknowledgeTerminal("CANCELLED"));
        assertFalse(handle.acknowledgeTerminal("COMPLETED"));
        assertEquals(RunCancellationHandle.State.FINISHED, handle.getState());
        assertEquals("CANCELLED", handle.getTerminalStatus());
        assertTrue(handle.isCancelled());
    }

    @Test
    void naturalCompletionPreventsLateCancellationFromOverwritingIt() {
        RunCancellationHandle handle = new RunCancellationHandle("run-1");

        assertTrue(handle.acknowledgeTerminal("COMPLETED"));
        assertFalse(handle.requestCancel());
        assertFalse(handle.isCancelled());
        assertEquals("COMPLETED", handle.getTerminalStatus());
    }
}
