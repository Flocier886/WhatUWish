package com.flocier.application.agent.authorization;

import com.flocier.domain.agent.file.ConversationFileRepository;
import com.flocier.domain.agent.file.ConversationFileSession;
import com.flocier.domain.agent.ledger.adapter.repository.ISessionLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.SessionLedgerEntity;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRole;
import com.flocier.types.auth.exception.AuthorizationException;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** Run 前归属边界：本人放行；未知/他人/已删除 404；归档只读 403。 */
class ConversationSessionAuthorizationServiceTest {

    private static final String SESSION_ID = "session-1";
    private static final String OWNER = "user-owner";

    private ISessionLedgerRepository sessions;
    private ConversationFileRepository fileSessions;

    @BeforeEach
    void setUp() {
        sessions = mock(ISessionLedgerRepository.class);
        fileSessions = mock(ConversationFileRepository.class);
    }

    @Test
    void ownerCanStartRunOnOwnLedgerSession() {
        when(sessions.findBySessionId(SESSION_ID))
                .thenReturn(Optional.of(ledgerSession(OWNER, false, null)));

        assertDoesNotThrow(() -> service(false).requireRunStartAccess(SESSION_ID, user(OWNER)));

        verify(fileSessions, never()).findSession(SESSION_ID);
    }

    @Test
    void otherUserSessionIsRejectedAsNotFound() {
        when(sessions.findBySessionId(SESSION_ID))
                .thenReturn(Optional.of(ledgerSession("user-other", false, null)));

        ResourceAccessDeniedException failure = assertThrows(ResourceAccessDeniedException.class,
                () -> service(false).requireRunStartAccess(SESSION_ID, user(OWNER)));

        assertEquals("RESOURCE_NOT_FOUND", failure.getCode());
    }

    @Test
    void unknownSessionIsRejectedBeforeSse() {
        when(sessions.findBySessionId(SESSION_ID)).thenReturn(Optional.empty());
        when(fileSessions.findSession(SESSION_ID)).thenReturn(Optional.empty());

        ResourceAccessDeniedException failure = assertThrows(ResourceAccessDeniedException.class,
                () -> service(false).requireRunStartAccess(SESSION_ID, user(OWNER)));

        assertEquals("RESOURCE_NOT_FOUND", failure.getCode());
    }

    @Test
    void firstRunWithOwnedFileSessionIsAcceptedBeforeLedgerExists() {
        when(sessions.findBySessionId(SESSION_ID)).thenReturn(Optional.empty());
        when(fileSessions.findSession(SESSION_ID))
                .thenReturn(Optional.of(fileSession(OWNER, null)));

        assertDoesNotThrow(() -> service(false).requireRunStartAccess(SESSION_ID, user(OWNER)));
    }

    @Test
    void otherUsersFileSessionIsRejectedAsNotFound() {
        when(sessions.findBySessionId(SESSION_ID)).thenReturn(Optional.empty());
        when(fileSessions.findSession(SESSION_ID))
                .thenReturn(Optional.of(fileSession("user-other", null)));

        ResourceAccessDeniedException failure = assertThrows(ResourceAccessDeniedException.class,
                () -> service(false).requireRunStartAccess(SESSION_ID, user(OWNER)));

        assertEquals("RESOURCE_NOT_FOUND", failure.getCode());
    }

    @Test
    void archivedSessionIsReadOnly() {
        when(sessions.findLifecycleBySessionId(SESSION_ID))
                .thenReturn(Optional.of(ledgerSession(OWNER, true, null)));

        AuthorizationException failure = assertThrows(AuthorizationException.class,
                () -> service(true).requireRunStartAccess(SESSION_ID, user(OWNER)));

        assertEquals("SESSION_ARCHIVED", failure.getCode());
    }

    @Test
    void deletedSessionIsRejectedAsNotFound() {
        when(sessions.findLifecycleBySessionId(SESSION_ID))
                .thenReturn(Optional.of(ledgerSession(OWNER, false, Instant.now())));

        ResourceAccessDeniedException failure = assertThrows(ResourceAccessDeniedException.class,
                () -> service(true).requireRunStartAccess(SESSION_ID, user(OWNER)));

        assertEquals("RESOURCE_NOT_FOUND", failure.getCode());
    }

    @Test
    void deletedFileSessionIsRejectedAsNotFound() {
        when(sessions.findLifecycleBySessionId(SESSION_ID)).thenReturn(Optional.empty());
        when(fileSessions.findSessionWithLifecycle(SESSION_ID))
                .thenReturn(Optional.of(fileSession(OWNER, Instant.now())));

        ResourceAccessDeniedException failure = assertThrows(ResourceAccessDeniedException.class,
                () -> service(true).requireRunStartAccess(SESSION_ID, user(OWNER)));

        assertEquals("RESOURCE_NOT_FOUND", failure.getCode());
    }

    @Test
    void legacyLedgerSessionWithoutOwnerIsAdminOnly() {
        when(sessions.findBySessionId(SESSION_ID))
                .thenReturn(Optional.of(ledgerSession(null, false, null)));

        assertThrows(ResourceAccessDeniedException.class,
                () -> service(false).requireRunStartAccess(SESSION_ID, user(OWNER)));
        assertDoesNotThrow(() -> service(false).requireRunStartAccess(SESSION_ID,
                new AuthenticatedUser("admin", "auth-admin", UserRole.ADMIN)));
    }

    @Test
    void lifecycleDisabledNeverTouchesLifecycleQueries() {
        assertThrows(ResourceAccessDeniedException.class,
                () -> service(false).requireRunStartAccess("missing", user(OWNER)));

        verify(sessions, never()).findLifecycleBySessionId("missing");
        verify(fileSessions, never()).findSessionWithLifecycle("missing");
    }

    private ConversationSessionAuthorizationService service(boolean lifecycleEnabled) {
        return new ConversationSessionAuthorizationService(sessions, fileSessions, lifecycleEnabled);
    }

    private static AuthenticatedUser user(String userId) {
        return new AuthenticatedUser(userId, "auth-" + userId, UserRole.USER);
    }

    private static SessionLedgerEntity ledgerSession(String userId, boolean archived, Instant deletedAt) {
        return SessionLedgerEntity.builder()
                .sessionId(SESSION_ID)
                .userId(userId)
                .archived(archived)
                .deletedAt(deletedAt)
                .build();
    }

    private static ConversationFileSession fileSession(String userId, Instant deletedAt) {
        return new ConversationFileSession(SESSION_ID, "0".repeat(64), Instant.now(),
                Instant.now().plusSeconds(60), userId, deletedAt);
    }
}
