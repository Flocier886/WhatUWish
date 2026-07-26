package com.flocier.application.agent.runtimeevent.history;

import com.flocier.domain.agent.runtime.event.RuntimeReplayEventMapper;
import com.flocier.domain.ledger.model.entity.LedgerRunQueryEntity;
import com.flocier.domain.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.ledger.model.entity.SessionLedgerEntity;
import com.flocier.domain.ledger.model.replay.RunReplayTimeline;
import com.flocier.domain.ledger.service.ExecutionReplayService;
import com.flocier.domain.ledger.service.LedgerQueryService;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class RuntimeHistoryQueryServiceTest {

    @Test
    void runDetailUsesTheFirstClassRunQueryInsteadOfLegacyExtension() {
        LedgerQueryService ledgerQuery = mock(LedgerQueryService.class);
        ExecutionReplayService replayService = mock(ExecutionReplayService.class);
        RunLedgerEntity run = run("run-primary", "session-1", "first-class input", Map.of("queryText", "legacy input"));
        when(ledgerQuery.queryRunView("run-primary"))
                .thenReturn(Optional.of(com.flocier.domain.ledger.model.entity.LedgerRunView.builder().run(run).build()));
        when(replayService.replayRun("run-primary")).thenReturn(timeline(run));

        RuntimeHistoryQueryService service = new RuntimeHistoryQueryService(ledgerQuery, replayService, new RuntimeReplayEventMapper());

        var detail = service.findRun("run-primary").orElseThrow();

        assertEquals("first-class input", detail.task());
    }

    @Test
    void sessionReplayNeverUsesLatestSessionQueryForRunsThatDidNotPersistInput() {
        LedgerQueryService ledgerQuery = mock(LedgerQueryService.class);
        ExecutionReplayService replayService = mock(ExecutionReplayService.class);
        RunLedgerEntity incompleteRun = run("run-incomplete", "session-legacy", null, Map.of());
        SessionLedgerEntity session = SessionLedgerEntity.builder()
                .sessionId("session-legacy")
                .latestQueryText("a later question that must not be backfilled")
                .startedAt(Instant.EPOCH)
                .lastActiveAt(Instant.EPOCH)
                .build();
        when(ledgerQuery.querySession("session-legacy")).thenReturn(Optional.of(session));
        when(ledgerQuery.queryRuns(any(LedgerRunQueryEntity.class))).thenReturn(List.of(incompleteRun));
        when(replayService.replaySession(eq("session-legacy"), eq(50))).thenReturn(List.of(timeline(incompleteRun)));

        RuntimeHistoryQueryService service = new RuntimeHistoryQueryService(ledgerQuery, replayService, new RuntimeReplayEventMapper());

        var detail = service.findSession("session-legacy", 50).orElseThrow();

        assertEquals("", detail.replays().get(0).task());
        assertTrue(detail.replays().get(0).dataIncomplete());
    }

    private RunReplayTimeline timeline(RunLedgerEntity run) {
        return RunReplayTimeline.builder()
                .runId(run.getRunId())
                .sessionId(run.getSessionId())
                .entries(List.of())
                .build();
    }

    private RunLedgerEntity run(String runId, String sessionId, String queryText, Map<String, Object> ext) {
        return RunLedgerEntity.builder()
                .runId(runId)
                .sessionId(sessionId)
                .requestId("request-" + runId)
                .agentId("react-runtime")
                .status("COMPLETED")
                .queryText(queryText)
                .ext(ext)
                .startedAt(Instant.EPOCH)
                .finishedAt(Instant.EPOCH)
                .build();
    }
}
