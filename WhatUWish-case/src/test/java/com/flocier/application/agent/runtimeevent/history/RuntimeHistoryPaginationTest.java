package com.flocier.application.agent.runtimeevent.history;

import com.flocier.domain.agent.runtime.event.RuntimeReplayAssembler;
import com.flocier.domain.agent.runtime.event.RuntimeReplayEventMapper;
import com.flocier.domain.agent.file.ConversationFileRepository;
import com.flocier.domain.agent.ledger.adapter.repository.IArtifactLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.LedgerRunQueryEntity;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.SessionLedgerEntity;
import com.flocier.domain.agent.ledger.service.ExecutionReplayService;
import com.flocier.domain.agent.ledger.service.LedgerQueryService;
import com.flocier.domain.agent.ledger.service.replay.rich.RichRuntimeReplayProjectorRegistry;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.UserRole;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** 会话与 Run 历史的键集分页：游标往返、跨页连续、管理员合并与非法游标。 */
class RuntimeHistoryPaginationTest {

    private static final String VIEWER_ID = "user-page";

    private final LedgerQueryService ledgerQuery = mock(LedgerQueryService.class);
    private final ExecutionReplayService replayService = mock(ExecutionReplayService.class);

    @BeforeEach
    void bindViewer() {
        UserRequestContext.bind(new AuthenticatedUser(VIEWER_ID, null, UserRole.USER));
    }

    @AfterEach
    void clearViewer() {
        UserRequestContext.clear();
    }

    @Test
    void cursorRoundTripsAndRejectsGarbage() {
        String encoded = RuntimeHistoryCursor.encode(Instant.ofEpochMilli(1700000000123L), "session-a");

        var decoded = RuntimeHistoryCursor.decode(encoded).orElseThrow();

        assertEquals(1700000000123L, decoded.at().toEpochMilli());
        assertEquals("session-a", decoded.id());
        assertTrue(RuntimeHistoryCursor.decode("not-a-cursor").isEmpty());
        assertThrows(IllegalArgumentException.class, () -> RuntimeHistoryCursor.require("not-a-cursor"));
    }

    @Test
    void sessionPagesContinueAfterCursorWithoutGaps() {
        SessionLedgerEntity newest = session("s-3", 30);
        SessionLedgerEntity middle = session("s-2", 20);
        SessionLedgerEntity oldest = session("s-1", 10);
        when(ledgerQuery.queryRecentSessionsByUser(VIEWER_ID, 3, null, null))
                .thenReturn(List.of(newest, middle, oldest));
        when(ledgerQuery.queryRecentSessionsByUser(eq(VIEWER_ID), eq(3), eq(middle.getLastActiveAt()),
                eq(middle.getSessionId()))).thenReturn(List.of(oldest));

        var first = service().listSessions(2, null);

        assertEquals(List.of("s-3", "s-2"), first.getSessions().stream()
                .map(item -> item.getSessionId()).toList());
        assertTrue(first.isHasMore());
        assertEquals(RuntimeHistoryCursor.encode(middle.getLastActiveAt(), middle.getSessionId()),
                first.getNextCursor());

        var second = service().listSessions(2, first.getNextCursor());

        assertEquals(List.of("s-1"), second.getSessions().stream().map(item -> item.getSessionId()).toList());
        assertFalse(second.isHasMore());
        assertNull(second.getNextCursor());
    }

    @Test
    void adminMergesLegacyHistoryIntoTheSameCursorOrder() {
        UserRequestContext.clear();
        UserRequestContext.bind(new AuthenticatedUser("admin", null, UserRole.ADMIN));
        SessionLedgerEntity owned = session("own", 20);
        SessionLedgerEntity legacy = session("legacy", null, 30);
        when(ledgerQuery.queryRecentSessionsByUser("admin", 3, null, null)).thenReturn(List.of(owned));
        when(ledgerQuery.queryLegacySessions(3, null, null)).thenReturn(List.of(legacy));

        var page = service().listSessions(2, null);

        assertEquals(List.of("legacy", "own"), page.getSessions().stream()
                .map(item -> item.getSessionId()).toList());
        assertFalse(page.isHasMore());
    }

    @Test
    void runPagesReportNextCursorAndStopAtTheEnd() {
        SessionLedgerEntity session = session("session-runs", 10);
        RunLedgerEntity newest = run("run-3", "session-runs", 30);
        RunLedgerEntity middle = run("run-2", "session-runs", 20);
        RunLedgerEntity oldest = run("run-1", "session-runs", 10);
        when(ledgerQuery.querySession("session-runs")).thenReturn(Optional.of(session));
        when(ledgerQuery.queryRuns(any(LedgerRunQueryEntity.class))).thenReturn(List.of(newest, middle, oldest));
        when(replayService.replayRuns(any())).thenReturn(List.of());

        var first = service().findSession("session-runs", 2, null, false).orElseThrow();

        assertEquals(2, first.getReplays().size());
        assertTrue(first.isHasMore());
        assertEquals(RuntimeHistoryCursor.encode(middle.getStartedAt(), middle.getRunId()), first.getNextCursor());
    }

    @Test
    void invalidCursorIsRejectedBeforeQuerying() {
        assertThrows(IllegalArgumentException.class, () -> service().listSessions(20, "broken-cursor"));
    }

    private RuntimeHistoryQueryService service() {
        return new RuntimeHistoryQueryService(ledgerQuery, replayService,
                new RuntimeHistoryReplayAssembler(new RuntimeReplayEventMapper(),
                        new RichRuntimeReplayProjectorRegistry(List.of()), new RuntimeReplayAssembler(),
                        mock(IArtifactLedgerRepository.class), mock(ConversationFileRepository.class)));
    }

    private SessionLedgerEntity session(String sessionId, long lastActiveEpochSecond) {
        return session(sessionId, VIEWER_ID, lastActiveEpochSecond);
    }

    private SessionLedgerEntity session(String sessionId, String userId, long lastActiveEpochSecond) {
        return SessionLedgerEntity.builder()
                .sessionId(sessionId)
                .userId(userId)
                .startedAt(Instant.EPOCH)
                .lastActiveAt(Instant.EPOCH.plusSeconds(lastActiveEpochSecond))
                .build();
    }

    private RunLedgerEntity run(String runId, String sessionId, long startedEpochSecond) {
        return RunLedgerEntity.builder()
                .runId(runId)
                .sessionId(sessionId)
                .userId(VIEWER_ID)
                .requestId("request-" + runId)
                .agentId("react-runtime")
                .status("COMPLETED")
                .startedAt(Instant.EPOCH.plusSeconds(startedEpochSecond))
                .build();
    }
}
