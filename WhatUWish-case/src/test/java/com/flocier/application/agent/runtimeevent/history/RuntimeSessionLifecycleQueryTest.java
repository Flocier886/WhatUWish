package com.flocier.application.agent.runtimeevent.history;

import com.flocier.domain.agent.file.ConversationFileRepository;
import com.flocier.domain.agent.ledger.adapter.repository.IArtifactLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.LedgerRunView;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.SessionLedgerEntity;
import com.flocier.domain.agent.ledger.service.ExecutionReplayService;
import com.flocier.domain.agent.ledger.service.LedgerQueryService;
import com.flocier.domain.agent.runtime.event.RuntimeReplayAssembler;
import com.flocier.domain.agent.runtime.event.RuntimeReplayEventMapper;
import com.flocier.domain.agent.ledger.service.replay.rich.RichRuntimeReplayProjectorRegistry;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.UserRole;
import com.flocier.types.exception.BadRequestException;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/** 生命周期开关下的会话列表：搜索、归档、置顶排序、v2 游标与删除可见性。 */
class RuntimeSessionLifecycleQueryTest {

    private static final String VIEWER_ID = "user-lifecycle";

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
    void cursorV2RoundTripsPinnedFlagAndV1CursorStillDecodes() {
        String v2 = RuntimeHistoryCursor.encodeSession(true, Instant.ofEpochMilli(1700000000123L), "session-a");
        var decodedV2 = RuntimeHistoryCursor.decode(v2).orElseThrow();
        assertEquals(1700000000123L, decodedV2.at().toEpochMilli());
        assertEquals("session-a", decodedV2.id());
        assertTrue(decodedV2.pinned());

        String v1 = RuntimeHistoryCursor.encode(Instant.ofEpochMilli(1700000000456L), "session-b");
        var decodedV1 = RuntimeHistoryCursor.decode(v1).orElseThrow();
        assertEquals(1700000000456L, decodedV1.at().toEpochMilli());
        assertEquals("session-b", decodedV1.id());
        assertFalse(decodedV1.pinned());

        String legacyV1 = Base64.getUrlEncoder().withoutPadding().encodeToString(
                "v1|1700000000789|session-c".getBytes(StandardCharsets.UTF_8));
        var decodedLegacy = RuntimeHistoryCursor.decode(legacyV1).orElseThrow();
        assertEquals(1700000000789L, decodedLegacy.at().toEpochMilli());
        assertEquals("session-c", decodedLegacy.id());
        assertFalse(decodedLegacy.pinned());

        String legacyWithSeparator = Base64.getUrlEncoder().withoutPadding().encodeToString(
                "v1|1700000000999|session|with|separators".getBytes(StandardCharsets.UTF_8));
        assertEquals("session|with|separators",
                RuntimeHistoryCursor.decode(legacyWithSeparator).orElseThrow().id());
    }

    @Test
    void disabledFlagUsesOldQueryAndIgnoresSearchAndArchived() {
        when(ledgerQuery.queryRecentSessionsByUser(VIEWER_ID, 11, null, null))
                .thenReturn(List.of(session("s-1", VIEWER_ID, 10, false, false, null)));

        var page = service(false).listSessions(10, null, "ignored", true);

        assertEquals(List.of("s-1"), page.getSessions().stream()
                .map(item -> item.getSessionId()).toList());
        assertFalse(page.getCapabilities().isSessionLifecycle());
        verify(ledgerQuery).queryRecentSessionsByUser(VIEWER_ID, 11, null, null);
        verifyNoInteractions(replayService);
    }

    @Test
    void lifecycleListOrdersPinnedFirstAndEmitsV2CursorAfterLastItem() {
        SessionLedgerEntity pinnedOld = session("s-pinned", VIEWER_ID, 10, true, false, null);
        SessionLedgerEntity newest = session("s-new", VIEWER_ID, 30, false, false, null);
        SessionLedgerEntity oldest = session("s-old", VIEWER_ID, 20, false, false, null);
        when(ledgerQuery.querySessionsByUser(VIEWER_ID, null, false, 3, null, null, null))
                .thenReturn(List.of(newest, pinnedOld, oldest));

        var page = service(true).listSessions(2, null, null, false);

        assertEquals(List.of("s-pinned", "s-new"), page.getSessions().stream()
                .map(item -> item.getSessionId()).toList());
        assertTrue(page.isHasMore());
        assertTrue(page.getCapabilities().isSessionLifecycle());
        assertEquals(RuntimeHistoryCursor.encodeSession(false, newest.getLastActiveAt(), "s-new"),
                page.getNextCursor());
    }

    @Test
    void lifecycleListQueriesArtifactCountsOncePerPageAndMapsArchivedAt() {
        Instant archivedAt = Instant.parse("2026-12-17T09:00:00Z");
        SessionLedgerEntity archived = SessionLedgerEntity.builder()
                .sessionId("s-archived").userId(VIEWER_ID)
                .startedAt(Instant.EPOCH).lastActiveAt(Instant.EPOCH.plusSeconds(30))
                .pinned(false).archived(true).archivedAt(archivedAt).build();
        SessionLedgerEntity active = session("s-active", VIEWER_ID, 20, false, false, null);
        when(ledgerQuery.querySessionsByUser(VIEWER_ID, null, true, 11, null, null, null))
                .thenReturn(List.of(archived, active));
        when(ledgerQuery.querySessionArtifactCounts(List.of("s-archived", "s-active")))
                .thenReturn(java.util.Map.of("s-archived", 4));

        var page = service(true).listSessions(10, null, null, true);

        assertEquals(2, page.getSessions().size());
        var archivedSummary = page.getSessions().stream()
                .filter(item -> "s-archived".equals(item.getSessionId())).findFirst().orElseThrow();
        assertEquals(archivedAt, archivedSummary.getArchivedAt());
        assertEquals(4, archivedSummary.getArtifactCount());
        var activeSummary = page.getSessions().stream()
                .filter(item -> "s-active".equals(item.getSessionId())).findFirst().orElseThrow();
        assertFalse(activeSummary.isArchived());
        assertEquals(null, activeSummary.getArchivedAt());
        assertEquals(0, activeSummary.getArtifactCount());
        verify(ledgerQuery, org.mockito.Mockito.times(1))
                .querySessionArtifactCounts(List.of("s-archived", "s-active"));
    }

    @Test
    void sessionDetailSummaryCarriesArtifactCountAndArchivedAt() {
        Instant archivedAt = Instant.parse("2026-12-17T10:00:00Z");
        SessionLedgerEntity archived = SessionLedgerEntity.builder()
                .sessionId("s-detail").userId(VIEWER_ID)
                .startedAt(Instant.EPOCH).lastActiveAt(Instant.EPOCH)
                .archived(true).archivedAt(archivedAt).build();
        when(ledgerQuery.querySessionLifecycle("s-detail")).thenReturn(Optional.of(archived));
        when(ledgerQuery.queryRuns(any())).thenReturn(List.of());
        when(replayService.replayRuns(any())).thenReturn(List.of());
        when(ledgerQuery.querySessionArtifactCounts(List.of("s-detail")))
                .thenReturn(java.util.Map.of("s-detail", 2));
        when(ledgerQuery.queryLlmInvocationsByRunIds(any())).thenReturn(List.of());

        var detail = service(true).findSession("s-detail", 20, false).orElseThrow();

        assertEquals(archivedAt, detail.getSession().getArchivedAt());
        assertEquals(2, detail.getSession().getArtifactCount());
        verify(ledgerQuery, org.mockito.Mockito.times(1)).querySessionArtifactCounts(List.of("s-detail"));
    }

    @Test
    void lifecycleListPassesTrimmedSearchAndArchivedFilterToRepository() {
        when(ledgerQuery.querySessionsByUser(VIEWER_ID, "50%_off", true, 11, null, null, null))
                .thenReturn(List.of());

        var page = service(true).listSessions(10, null, "  50%_off  ", true);

        assertTrue(page.getSessions().isEmpty());
        assertFalse(page.isHasMore());
    }

    @Test
    void lifecycleListRejectsOverlongSearchBeforeQuerying() {
        BadRequestException failure = assertThrows(BadRequestException.class,
                () -> service(true).listSessions(10, null, "a".repeat(101), false));

        assertEquals("400", failure.getCode());
        verifyNoInteractions(ledgerQuery, replayService);
    }

    @Test
    void lifecycleListFollowsPinnedCursorAcrossPages() {
        SessionLedgerEntity pinned = session("s-pinned", VIEWER_ID, 10, true, false, null);
        String cursor = RuntimeHistoryCursor.encodeSession(true, pinned.getLastActiveAt(), "s-pinned");
        when(ledgerQuery.querySessionsByUser(VIEWER_ID, null, false, 11, pinned.getLastActiveAt(), true, "s-pinned"))
                .thenReturn(List.of(session("s-next", VIEWER_ID, 5, false, false, null)));

        var page = service(true).listSessions(10, cursor, null, false);

        assertEquals(List.of("s-next"), page.getSessions().stream()
                .map(item -> item.getSessionId()).toList());
        assertFalse(page.isHasMore());
    }

    @Test
    void deletedSessionIsInvisibleToDetailAndRunReplay() {
        SessionLedgerEntity deleted = session("s-deleted", VIEWER_ID, 10, false, false, Instant.EPOCH);
        when(ledgerQuery.querySessionLifecycle("s-deleted")).thenReturn(Optional.of(deleted));
        RunLedgerEntity run = run("run-deleted", "s-deleted");
        when(ledgerQuery.queryRunView("run-deleted"))
                .thenReturn(Optional.of(LedgerRunView.builder().run(run).build()));

        RuntimeHistoryQueryService service = service(true);

        assertTrue(service.findSession("s-deleted", 20, false).isEmpty());
        assertTrue(service.findRun("run-deleted").isEmpty());
        verify(ledgerQuery, never()).queryRuns(any());
        verifyNoInteractions(replayService);
    }

    @Test
    void activeSessionStillReadableWithLifecycleEnabled() {
        SessionLedgerEntity active = session("s-active", VIEWER_ID, 10, false, false, null);
        when(ledgerQuery.querySessionLifecycle("s-active")).thenReturn(Optional.of(active));
        when(ledgerQuery.queryRuns(any())).thenReturn(List.of());
        when(replayService.replayRuns(any())).thenReturn(List.of());

        var detail = service(true).findSession("s-active", 20, false).orElseThrow();

        assertEquals("s-active", detail.getSession().getSessionId());
    }

    private RuntimeHistoryQueryService service(boolean lifecycleEnabled) {
        RuntimeHistoryQueryService service = new RuntimeHistoryQueryService(ledgerQuery, replayService,
                new RuntimeHistoryReplayAssembler(new RuntimeReplayEventMapper(),
                        new RichRuntimeReplayProjectorRegistry(List.of()), new RuntimeReplayAssembler(),
                        mock(IArtifactLedgerRepository.class), mock(ConversationFileRepository.class)));
        ReflectionTestUtils.setField(service, "sessionLifecycleEnabled", lifecycleEnabled);
        return service;
    }

    private SessionLedgerEntity session(String sessionId, String userId, long lastActiveEpochSecond,
                                        boolean pinned, boolean archived, Instant deletedAt) {
        return SessionLedgerEntity.builder()
                .sessionId(sessionId)
                .userId(userId)
                .startedAt(Instant.EPOCH)
                .lastActiveAt(Instant.EPOCH.plusSeconds(lastActiveEpochSecond))
                .pinned(pinned)
                .archived(archived)
                .deletedAt(deletedAt)
                .build();
    }

    private RunLedgerEntity run(String runId, String sessionId) {
        return RunLedgerEntity.builder()
                .runId(runId)
                .sessionId(sessionId)
                .userId(VIEWER_ID)
                .requestId("req-" + runId)
                .agentId("react-runtime")
                .status("COMPLETED")
                .startedAt(Instant.EPOCH)
                .build();
    }
}
