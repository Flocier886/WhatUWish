package com.flocier.application.agent.ledger;

import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerStats;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** 取消是终态但不是失败：finished/failed 计数语义必须保持分开。 */
class RunLedgerStatsCancelledTest {

    @Test
    void cancelledIsTerminalButNotFailed() {
        assertTrue(RunLedgerStats.isCancelledStatus("cancelled"));
        assertTrue(RunLedgerStats.isTerminalStatus("CANCELLED"));
        assertFalse(RunLedgerStats.isFailedStatus("CANCELLED"));
        assertFalse(RunLedgerStats.isCompletedStatus("CANCELLED"));
    }

    @Test
    void cancelledRunsCountNeitherFinishedNorFailed() {
        RunLedgerStats stats = RunLedgerStats.fromRuns(List.of(
                run("RUNNING"), run("COMPLETED"), run("FAILED"), run("CANCELLED")));

        assertEquals(4, stats.getRunCount());
        assertEquals(1, stats.getFinishedRunCount());
        assertEquals(1, stats.getFailedRunCount());
    }

    @Test
    void errorStillCountsAsFailureAndWaitingIsNotTerminal() {
        assertTrue(RunLedgerStats.isFailedStatus("ERROR"));
        assertFalse(RunLedgerStats.isTerminalStatus("WAITING_USER_INPUT"));
    }

    private RunLedgerEntity run(String status) {
        return RunLedgerEntity.builder().runId("run-" + status).status(status).build();
    }
}
