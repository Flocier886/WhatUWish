package com.flocier.application.agent.execute.cancel;

import com.flocier.domain.agent.ledger.adapter.repository.IRunLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.ISessionLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.SessionLedgerEntity;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.UserRole;
import com.flocier.types.auth.exception.AuthenticationException;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/** 取消 API 的受理矩阵：幂等终态、无令牌 409、跨用户/已删除 404。 */
class RunCancellationServiceTest {

    private static final String OWNER = "user-owner";

    private RunCancellationRegistry registry;
    private IRunLedgerRepository runs;
    private ISessionLedgerRepository sessions;
    private RunCancellationService service;

    @BeforeEach
    void setUp() {
        UserRequestContext.bind(new AuthenticatedUser(OWNER, "auth-owner", UserRole.USER));
        registry = new RunCancellationRegistry();
        runs = mock(IRunLedgerRepository.class);
        sessions = mock(ISessionLedgerRepository.class);
        service = new RunCancellationService(registry, runs, sessions);
    }

    @AfterEach
    void tearDown() {
        UserRequestContext.clear();
    }

    @Test
    void activeOwnedRunIsAcceptedOnceAndSecondClickStaysCancelling() {
        ownedRun("RUNNING");
        registry.register("run-1");

        RunCancelResultDTO first = service.cancel("run-1");
        RunCancelResultDTO second = service.cancel("run-1");

        assertTrue(first.accepted());
        assertEquals("CANCELLING", first.status());
        assertTrue(second.accepted());
        assertEquals("CANCELLING", second.status());
        assertTrue(registry.find("run-1").orElseThrow().isCancelled());
    }

    @Test
    void terminalRunReturnsIdempotentNotAcceptedResult() {
        ownedRun("CANCELLED");

        RunCancelResultDTO result = service.cancel("run-1");

        assertFalse(result.accepted());
        assertEquals("CANCELLED", result.status());
    }

    @Test
    void waitingRunIsAlreadyTerminalAndSuccessNormalizesToCompleted() {
        ownedRun("WAITING_USER_INPUT");
        RunCancelResultDTO waiting = service.cancel("run-1");

        when(runs.findByRunId("run-1")).thenReturn(Optional.of(run("SUCCESS")));
        RunCancelResultDTO completed = service.cancel("run-1");

        assertFalse(waiting.accepted());
        assertEquals("WAITING_USER_INPUT", waiting.status());
        assertFalse(completed.accepted());
        assertEquals("COMPLETED", completed.status());
    }

    @Test
    void workerFinishingDuringRequestReturnsFreshTerminalInsteadOf409() {
        RunLedgerEntity running = run("RUNNING");
        when(runs.findByRunId("run-1")).thenReturn(Optional.of(running), Optional.of(run("COMPLETED")));
        when(sessions.findBySessionId("session-1")).thenReturn(Optional.of(session(OWNER)));
        RunCancellationHandle handle = registry.register("run-1");
        handle.acknowledgeTerminal("COMPLETED");

        RunCancelResultDTO result = service.cancel("run-1");

        assertFalse(result.accepted());
        assertEquals("COMPLETED", result.status());
    }

    @Test
    void runningRunWithoutLiveTokenReturnsExplicitNotCancellable() {
        ownedRun("RUNNING");

        RunNotCancellableException exception = assertThrows(RunNotCancellableException.class,
                () -> service.cancel("run-1"));

        assertEquals("run-1", exception.getRunId());
    }

    @Test
    void crossUserAndAdminCannotCancelSomeoneElsesRun() {
        UserRequestContext.bind(new AuthenticatedUser("user-other", "auth", UserRole.USER));
        ownedRun("RUNNING");
        registry.register("run-1");

        assertThrows(ResourceAccessDeniedException.class, () -> service.cancel("run-1"));

        UserRequestContext.bind(new AuthenticatedUser("user-admin", "auth", UserRole.ADMIN));
        assertThrows(ResourceAccessDeniedException.class, () -> service.cancel("run-1"));
        assertFalse(registry.find("run-1").orElseThrow().isCancelled());
    }

    @Test
    void deletedSessionOrMissingRunIsTreatedAsNotFound() {
        ownedRun("RUNNING");
        SessionLedgerEntity deleted = session(OWNER);
        deleted.setDeletedAt(Instant.EPOCH);
        when(sessions.findBySessionId("session-1")).thenReturn(Optional.of(deleted));

        assertThrows(ResourceAccessDeniedException.class, () -> service.cancel("run-1"));

        when(runs.findByRunId("run-1")).thenReturn(Optional.empty());
        assertThrows(ResourceAccessDeniedException.class, () -> service.cancel("run-1"));
    }

    @Test
    void unauthenticatedRequestIsRejectedBeforeRepositoryAccess() {
        UserRequestContext.clear();

        assertThrows(AuthenticationException.class, () -> service.cancel("run-1"));
        verifyNoInteractions(runs, sessions);
    }

    private void ownedRun(String status) {
        when(runs.findByRunId("run-1")).thenReturn(Optional.of(run(status)));
        when(sessions.findBySessionId("session-1")).thenReturn(Optional.of(session(OWNER)));
    }

    private RunLedgerEntity run(String status) {
        return RunLedgerEntity.builder().runId("run-1").sessionId("session-1").requestId("request-1")
                .agentId("react-runtime").userId(OWNER).status(status).startedAt(Instant.EPOCH).build();
    }

    private SessionLedgerEntity session(String userId) {
        return SessionLedgerEntity.builder().sessionId("session-1").userId(userId).status("ACTIVE")
                .startedAt(Instant.EPOCH).lastActiveAt(Instant.EPOCH).build();
    }
}
