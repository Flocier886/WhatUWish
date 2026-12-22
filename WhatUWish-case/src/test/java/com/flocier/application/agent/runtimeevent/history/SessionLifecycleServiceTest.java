package com.flocier.application.agent.runtimeevent.history;

import com.flocier.application.agent.runtimeevent.history.dto.DeleteSessionResultDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeSessionSummaryDTO;
import com.flocier.application.agent.runtimeevent.history.dto.SessionUpdateCommand;
import com.flocier.domain.agent.file.ConversationFileRecord;
import com.flocier.domain.agent.file.ConversationFileRepository;
import com.flocier.domain.agent.ledger.adapter.repository.IArtifactLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.IRunLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.ISessionLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.SessionLedgerEntity;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.UserRole;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import com.flocier.types.exception.BadRequestException;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/** 会话改名/置顶/归档/软删除：开关、校验、归属、计数与幂等。 */
class SessionLifecycleServiceTest {

    private static final String OWNER = "user-owner";

    private ISessionLedgerRepository sessions;
    private IRunLedgerRepository runs;
    private IArtifactLedgerRepository artifacts;
    private ConversationFileRepository files;

    @BeforeEach
    void setUp() {
        UserRequestContext.bind(new AuthenticatedUser(OWNER, "auth-owner", UserRole.USER));
        sessions = mock(ISessionLedgerRepository.class);
        runs = mock(IRunLedgerRepository.class);
        artifacts = mock(IArtifactLedgerRepository.class);
        files = mock(ConversationFileRepository.class);
        when(files.listFiles(anyString())).thenReturn(List.of());
    }

    @AfterEach
    void tearDown() {
        UserRequestContext.clear();
    }

    @Test
    void disabledFlagRejectsLifecycleOperationsBeforeTouchingRepositories() {
        SessionLifecycleService service = service(false);

        assertFalse(service.isEnabled());
        assertThrows(IllegalStateException.class,
                () -> service.update("s-1", new SessionUpdateCommand("标题", null, null)));
        assertThrows(IllegalStateException.class, () -> service.delete("s-1"));
        verifyNoInteractions(sessions, runs, artifacts, files);
    }

    @Test
    void updateAppliesTitlePinnedAndArchivedWithoutChangingLastActiveAt() {
        SessionLedgerEntity session = session("s-1", OWNER, null);
        session.setTitle("旧标题");
        Instant lastActiveAt = session.getLastActiveAt();
        when(sessions.findLifecycleBySessionIdForUpdate("s-1")).thenReturn(Optional.of(session));
        ArgumentCaptor<SessionLedgerEntity> captured = ArgumentCaptor.forClass(SessionLedgerEntity.class);

        RuntimeSessionSummaryDTO summary = service(true)
                .update("s-1", new SessionUpdateCommand("  新标题  ", true, true));

        verify(sessions).updateLifecycle(captured.capture());
        assertEquals("新标题", captured.getValue().getTitle());
        assertEquals(Boolean.TRUE, captured.getValue().getPinned());
        assertEquals(Boolean.TRUE, captured.getValue().getArchived());
        assertEquals(lastActiveAt, captured.getValue().getLastActiveAt());
        assertEquals("新标题", summary.getTitle());
        assertTrue(summary.isPinned());
        assertTrue(summary.isArchived());
    }

    @Test
    void updateAllowsClearingPinnedOrArchivingWithExplicitFalse() {
        SessionLedgerEntity session = session("s-1", OWNER, null);
        session.setPinned(true);
        session.setArchived(true);
        when(sessions.findLifecycleBySessionIdForUpdate("s-1")).thenReturn(Optional.of(session));

        RuntimeSessionSummaryDTO summary = service(true)
                .update("s-1", new SessionUpdateCommand(null, false, false));

        assertFalse(summary.isPinned());
        assertFalse(summary.isArchived());
        assertEquals("旧标题", summary.getTitle());
    }

    @Test
    void updateRejectsEmptyPayloadAndInvalidTitles() {
        SessionLifecycleService service = service(true);

        BadRequestException empty = assertThrows(BadRequestException.class,
                () -> service.update("s-1", new SessionUpdateCommand(null, null, null)));
        assertEquals("400", empty.getCode());
        BadRequestException blank = assertThrows(BadRequestException.class,
                () -> service.update("s-1", new SessionUpdateCommand("   ", null, null)));
        assertEquals("400", blank.getCode());
        BadRequestException tooLong = assertThrows(BadRequestException.class,
                () -> service.update("s-1", new SessionUpdateCommand("a".repeat(81), null, null)));
        assertEquals("400", tooLong.getCode());
        verifyNoInteractions(sessions);
    }

    @Test
    void updateAcceptsEightyCharacterTitle() {
        SessionLedgerEntity session = session("s-1", OWNER, null);
        when(sessions.findLifecycleBySessionIdForUpdate("s-1")).thenReturn(Optional.of(session));
        String title = "标".repeat(80);

        assertEquals(title, service(true).update("s-1", new SessionUpdateCommand(title, null, null)).getTitle());
    }

    @Test
    void updateTreatsAnotherUsersSessionAsNotFound() {
        bind("user-intruder");
        when(sessions.findLifecycleBySessionIdForUpdate("s-1"))
                .thenReturn(Optional.of(session("s-1", OWNER, null)));

        ResourceAccessDeniedException failure = assertThrows(ResourceAccessDeniedException.class,
                () -> service(true).update("s-1", new SessionUpdateCommand("标题", null, null)));

        assertEquals("RESOURCE_NOT_FOUND", failure.getCode());
        verify(sessions, never()).updateLifecycle(any());
    }

    @Test
    void updateTreatsMissingAndDeletedSessionsAsNotFound() {
        when(sessions.findLifecycleBySessionIdForUpdate("missing")).thenReturn(Optional.empty());
        when(sessions.findLifecycleBySessionIdForUpdate("deleted"))
                .thenReturn(Optional.of(session("deleted", OWNER, Instant.EPOCH)));

        assertEquals("RESOURCE_NOT_FOUND", assertThrows(ResourceAccessDeniedException.class,
                () -> service(true).update("missing", new SessionUpdateCommand("标题", null, null))).getCode());
        assertEquals("RESOURCE_NOT_FOUND", assertThrows(ResourceAccessDeniedException.class,
                () -> service(true).update("deleted", new SessionUpdateCommand("标题", null, null))).getCode());
        verify(sessions, never()).updateLifecycle(any());
    }

    @Test
    void updateIsTransactionalAndLocksRowBeforeReadModifyWrite() throws Exception {
        SessionLedgerEntity session = session("s-1", OWNER, null);
        when(sessions.findLifecycleBySessionIdForUpdate("s-1")).thenReturn(Optional.of(session));

        service(true).update("s-1", new SessionUpdateCommand("新标题", null, null));

        verify(sessions).findLifecycleBySessionIdForUpdate("s-1");
        verify(sessions, never()).findLifecycleBySessionId("s-1");
        assertNotNull(SessionLifecycleService.class
                .getMethod("update", String.class, SessionUpdateCommand.class)
                .getAnnotation(Transactional.class));
        assertNotNull(SessionLifecycleService.class
                .getMethod("delete", String.class)
                .getAnnotation(Transactional.class));
    }

    @Test
    void updateAfterConcurrentDeleteReturnsNotFoundWithoutWriting() {
        when(sessions.findLifecycleBySessionIdForUpdate("s-1"))
                .thenReturn(Optional.of(session("s-1", OWNER, Instant.EPOCH)));

        ResourceAccessDeniedException failure = assertThrows(ResourceAccessDeniedException.class,
                () -> service(true).update("s-1", new SessionUpdateCommand("新标题", null, null)));

        assertEquals("RESOURCE_NOT_FOUND", failure.getCode());
        verify(sessions, never()).updateLifecycle(any());
    }

    @Test
    void updateRecordsArchivedAtOnArchivePreservesOnRepeatedArchiveAndClearsOnUnarchive() {
        SessionLedgerEntity session = session("s-1", OWNER, null);
        when(sessions.findLifecycleBySessionIdForUpdate("s-1")).thenReturn(Optional.of(session));
        SessionLifecycleService service = service(true);
        Instant before = Instant.now();

        RuntimeSessionSummaryDTO archived = service.update("s-1",
                new SessionUpdateCommand(null, null, true));

        assertTrue(archived.isArchived());
        assertNotNull(archived.getArchivedAt());
        assertFalse(archived.getArchivedAt().isBefore(before));
        Instant archivedAt = archived.getArchivedAt();
        assertEquals(archivedAt, session.getArchivedAt());

        RuntimeSessionSummaryDTO renamed = service.update("s-1",
                new SessionUpdateCommand("改名", true, null));
        assertEquals(archivedAt, renamed.getArchivedAt(), "改名/置顶不应改写归档时间");
        RuntimeSessionSummaryDTO archivedAgain = service.update("s-1",
                new SessionUpdateCommand(null, null, true));
        assertEquals(archivedAt, archivedAgain.getArchivedAt(), "重复归档应保留原归档时间");

        RuntimeSessionSummaryDTO restored = service.update("s-1",
                new SessionUpdateCommand(null, null, false));
        assertFalse(restored.isArchived());
        assertNull(restored.getArchivedAt());
        assertNull(session.getArchivedAt());
    }

    @Test
    void updateReturnsVisibleArtifactCountFromBatchCounter() {
        SessionLedgerEntity session = session("s-1", OWNER, null);
        when(sessions.findLifecycleBySessionIdForUpdate("s-1")).thenReturn(Optional.of(session));
        when(artifacts.countVisibleOutputArtifactsBySessionIds(List.of("s-1")))
                .thenReturn(Map.of("s-1", 4));

        RuntimeSessionSummaryDTO summary = service(true)
                .update("s-1", new SessionUpdateCommand("新标题", null, null));

        assertEquals(4, summary.getArtifactCount());
        verify(artifacts).countVisibleOutputArtifactsBySessionIds(List.of("s-1"));
    }

    @Test
    void deleteMarksSessionAndFileSessionInOneCallAndReportsCounts() {
        SessionLedgerEntity session = session("s-1", OWNER, null);
        when(sessions.findLifecycleBySessionIdForUpdate("s-1")).thenReturn(Optional.of(session));
        when(runs.findBySessionId("s-1", Integer.MAX_VALUE)).thenReturn(List.of(
                run("run-1", "s-1"), run("run-2", "s-1"), run("run-without-id", "s-1")));
        when(artifacts.findByRunIds(eq(List.of("run-1", "run-2", "run-without-id"))))
                .thenReturn(List.of(artifact("a-1", "run-1"), artifact("a-2", "run-2"), artifact("a-3", "run-2")));
        when(files.listFiles("s-1")).thenReturn(List.of(
                file("f-1", null), file("f-2", Instant.EPOCH)));
        ArgumentCaptor<SessionLedgerEntity> captured = ArgumentCaptor.forClass(SessionLedgerEntity.class);

        DeleteSessionResultDTO result = service(true).delete("s-1");

        assertTrue(result.deleted());
        assertEquals("s-1", result.sessionId());
        assertEquals(3, result.runCount());
        assertEquals(1, result.fileCount());
        assertEquals(3, result.artifactCount());
        verify(sessions).updateLifecycle(captured.capture());
        assertNotNull(captured.getValue().getDeletedAt());
        verify(files).markSessionDeleted(eq("s-1"), any(Instant.class));
        verify(sessions).findLifecycleBySessionIdForUpdate("s-1");
        verify(sessions, never()).findLifecycleBySessionId("s-1");
    }

    @Test
    void repeatedDeleteIsIdempotentAndDoesNotTouchChildTables() {
        Instant deletedAt = Instant.EPOCH.plusSeconds(60);
        when(sessions.findLifecycleBySessionIdForUpdate("s-1"))
                .thenReturn(Optional.of(session("s-1", OWNER, deletedAt)));

        DeleteSessionResultDTO result = service(true).delete("s-1");

        assertFalse(result.deleted());
        assertEquals(0, result.runCount());
        assertEquals(0, result.fileCount());
        assertEquals(0, result.artifactCount());
        verify(sessions, never()).updateLifecycle(any());
        verify(files, never()).markSessionDeleted(anyString(), any());
        verifyNoInteractions(runs, artifacts);
    }

    @Test
    void deleteTreatsAnotherUsersSessionAsNotFoundWithoutWriting() {
        bind("user-intruder");
        when(sessions.findLifecycleBySessionIdForUpdate("s-1"))
                .thenReturn(Optional.of(session("s-1", OWNER, null)));

        assertEquals("RESOURCE_NOT_FOUND", assertThrows(ResourceAccessDeniedException.class,
                () -> service(true).delete("s-1")).getCode());

        verify(sessions, never()).updateLifecycle(any());
        verifyNoInteractions(runs, artifacts, files);
    }

    @Test
    void isDeletedHonorsFlagAndDeletionState() {
        when(sessions.findLifecycleBySessionId("deleted"))
                .thenReturn(Optional.of(session("deleted", OWNER, Instant.EPOCH)));
        when(sessions.findLifecycleBySessionId("active"))
                .thenReturn(Optional.of(session("active", OWNER, null)));

        assertFalse(service(false).isDeleted("deleted"));
        assertTrue(service(true).isDeleted("deleted"));
        assertFalse(service(true).isDeleted("active"));
        assertFalse(service(true).isDeleted("missing"));
    }

    private SessionLifecycleService service(boolean enabled) {
        return new SessionLifecycleService(sessions, runs, artifacts, files, enabled);
    }

    private void bind(String userId) {
        UserRequestContext.bind(new AuthenticatedUser(userId, "auth-" + userId, UserRole.USER));
    }

    private SessionLedgerEntity session(String sessionId, String userId, Instant deletedAt) {
        return SessionLedgerEntity.builder()
                .sessionId(sessionId)
                .userId(userId)
                .title("旧标题")
                .startedAt(Instant.EPOCH)
                .lastActiveAt(Instant.EPOCH.plusSeconds(10))
                .updatedAt(Instant.EPOCH)
                .deletedAt(deletedAt)
                .build();
    }

    private RunLedgerEntity run(String runId, String sessionId) {
        return RunLedgerEntity.builder()
                .runId(runId)
                .sessionId(sessionId)
                .userId(OWNER)
                .requestId("req-" + runId)
                .agentId("react-runtime")
                .status("COMPLETED")
                .startedAt(Instant.EPOCH)
                .build();
    }

    private ArtifactLedgerEntity artifact(String artifactId, String runId) {
        return ArtifactLedgerEntity.builder()
                .artifactId(artifactId)
                .runId(runId)
                .artifactRole("output")
                .visibility("visible")
                .deleted(0)
                .createdAt(Instant.EPOCH)
                .build();
    }

    private ConversationFileRecord file(String fileId, Instant removedAt) {
        return new ConversationFileRecord(fileId, "s-1", fileId + ".txt", "text/plain", 1L, "hash",
                "local_artifact_storage", "key/" + fileId, "READY", Instant.EPOCH, removedAt);
    }
}
