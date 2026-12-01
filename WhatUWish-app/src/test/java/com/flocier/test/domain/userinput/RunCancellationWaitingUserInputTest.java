package com.flocier.test.domain.userinput;

import com.flocier.application.agent.execute.cancel.RunCancelResultDTO;
import com.flocier.application.agent.execute.cancel.RunCancellationRegistry;
import com.flocier.application.agent.execute.cancel.RunCancellationService;
import com.flocier.application.agent.userinput.UserInputAnswerCommand;
import com.flocier.application.agent.userinput.UserInputApplicationService;
import com.flocier.domain.agent.ledger.adapter.repository.IRunLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.ISessionLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.SessionLedgerEntity;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestRecord;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestStatuses;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryUserInputRequestRepository;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.UserRole;
import com.flocier.types.exception.ConflictException;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.Instant;
import java.util.Optional;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** 等待中的 HITL Run 可被显式停止；桌面等待保持旧的幂等终态语义。 */
public class RunCancellationWaitingUserInputTest {

    private static final String OWNER = "user-a";

    private IRunLedgerRepository runs;
    private ISessionLedgerRepository sessions;
    private InMemoryUserInputRequestRepository inputs;
    private RunLedgerEntity run;
    private RunCancellationService service;

    @Before
    public void setUp() {
        UserRequestContext.bind(new AuthenticatedUser(OWNER, "auth", UserRole.USER));
        runs = mock(IRunLedgerRepository.class);
        sessions = mock(ISessionLedgerRepository.class);
        inputs = new InMemoryUserInputRequestRepository();
        run = RunLedgerEntity.builder().runId("run-1").sessionId("session-1").requestId("request-1")
                .agentId("react-runtime").userId(OWNER).status("WAITING_USER_INPUT")
                .startedAt(Instant.EPOCH).build();
        when(runs.findByRunId("run-1")).thenReturn(Optional.of(run));
        when(sessions.findBySessionId("session-1")).thenReturn(Optional.of(SessionLedgerEntity.builder()
                .sessionId("session-1").userId(OWNER).status("ACTIVE")
                .startedAt(Instant.EPOCH).lastActiveAt(Instant.EPOCH).build()));
        service = new RunCancellationService(new RunCancellationRegistry(), runs, sessions);
        ReflectionTestUtils.setField(service, "userInputRequestRepository", inputs);
    }

    @After
    public void tearDown() {
        UserRequestContext.clear();
    }

    @Test
    public void waitingHitlRunIsCancelledAndRequestCannotResume() {
        inputs.insert(pending("ui_1"));

        RunCancelResultDTO result = service.cancel("run-1");

        assertTrue(result.accepted());
        assertEquals("CANCELLED", result.status());
        assertEquals("CANCELLED", run.getStatus());
        assertEquals("RUN_CANCELLED", run.getErrorCode());
        assertEquals(UserInputRequestStatuses.CANCELLED,
                inputs.findByRequestId("ui_1").orElseThrow().getStatus());
        verify(runs).update(run);
    }

    @Test
    public void expiredRequestCanCancelAndCannotBeAnswered() {
        inputs.insert(expired("ui_expired"));

        RunCancelResultDTO result = service.cancel("run-1");

        assertTrue(result.accepted());
        assertEquals("CANCELLED", result.status());
        assertEquals("CANCELLED", run.getStatus());
        assertEquals(UserInputRequestStatuses.CANCELLED,
                inputs.findByRequestId("ui_expired").orElseThrow().getStatus());
        verify(runs).update(run);

        UserInputApplicationService answers = new UserInputApplicationService(inputs, runs, sessions, true);
        ConflictException conflict = assertThrows(ConflictException.class,
                () -> answers.answer("session-1", "ui_expired",
                        new UserInputAnswerCommand("opt_1", null)));
        assertEquals("USER_INPUT_NOT_ANSWERABLE", conflict.getCode());
    }

    @Test
    public void repeatedCancelIsIdempotentAndKeepsCancelledStatus() {
        inputs.insert(expired("ui_expired"));

        RunCancelResultDTO first = service.cancel("run-1");
        RunCancelResultDTO second = service.cancel("run-1");

        assertTrue(first.accepted());
        assertFalse(second.accepted());
        assertEquals("CANCELLED", second.status());
        verify(runs, times(1)).update(run);
        assertEquals(UserInputRequestStatuses.CANCELLED,
                inputs.findByRequestId("ui_expired").orElseThrow().getStatus());
    }

    @Test
    public void desktopWaitingWithoutHitlRequestKeepsOldSemantics() {
        RunCancelResultDTO result = service.cancel("run-1");

        assertFalse(result.accepted());
        assertEquals("WAITING_USER_INPUT", result.status());
        verify(runs, never()).update(run);
    }

    private UserInputRequestRecord expired(String requestId) {
        UserInputRequestRecord record = pending(requestId);
        record.setStatus(UserInputRequestStatuses.EXPIRED);
        record.setExpiresAt(Instant.EPOCH);
        return record;
    }

    private UserInputRequestRecord pending(String requestId) {
        UserInputRequestRecord record = new UserInputRequestRecord();
        record.setRequestId(requestId);
        record.setRunId("run-1");
        record.setSessionId("session-1");
        record.setUserId(OWNER);
        record.setToolCallId("call-1");
        record.setKind("QUESTION");
        record.setQuestion("继续吗？");
        record.setAllowFreeText(true);
        record.setStatus(UserInputRequestStatuses.PENDING);
        record.setCreatedAt(Instant.EPOCH);
        return record;
    }
}
