package com.flocier.test.domain.userinput;

import com.flocier.application.agent.userinput.UserInputAnswerCommand;
import com.flocier.application.agent.userinput.UserInputAnswerResultDTO;
import com.flocier.application.agent.userinput.UserInputApplicationService;
import com.flocier.application.agent.userinput.UserInputFeatureUnavailableException;
import com.flocier.application.agent.userinput.UserInputRequestDTO;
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
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import com.flocier.types.exception.BadRequestException;
import com.flocier.types.exception.ConflictException;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** 回答幂等、过期/取消 409、跨用户 404、CAS 续跑与开关关闭。 */
public class UserInputApplicationServiceTest {

    private static final String OWNER = "user-a";
    private static final String OPTIONS = "[{\"id\":\"opt_1\",\"label\":\"按注册时间\"},"
            + "{\"id\":\"opt_2\",\"label\":\"按首次登录\"}]";

    private InMemoryUserInputRequestRepository repository;
    private IRunLedgerRepository runs;
    private ISessionLedgerRepository sessions;

    @Before
    public void setUp() {
        UserRequestContext.bind(new AuthenticatedUser(OWNER, "auth", UserRole.USER));
        repository = new InMemoryUserInputRequestRepository();
        runs = mock(IRunLedgerRepository.class);
        sessions = mock(ISessionLedgerRepository.class);
        when(runs.findByRunId("run-1")).thenReturn(Optional.of(run(OWNER)));
        when(sessions.findBySessionId("session-1")).thenReturn(Optional.of(session(OWNER)));
    }

    @After
    public void tearDown() {
        UserRequestContext.clear();
    }

    @Test
    public void answerIsIdempotentAndResumeCanOnlyBeClaimedOnce() {
        UserInputApplicationService service = service(true);
        repository.insert(pending("ui_1", OWNER, OPTIONS, Instant.now().plusSeconds(600), true));

        UserInputAnswerResultDTO first = service.answer("session-1", "ui_1",
                new UserInputAnswerCommand("opt_1", null));
        UserInputAnswerResultDTO second = service.answer("session-1", "ui_1",
                new UserInputAnswerCommand("opt_1", null));

        assertEquals(UserInputRequestStatuses.ANSWERED, first.status());
        assertNotNull(first.resumeRequestId());
        assertEquals(first.resumeRequestId(), second.resumeRequestId());
        assertNotNull(service.requireResume("session-1", first.resumeRequestId()));

        service.claimResume("session-1", first.resumeRequestId(), "run-2");
        ConflictException claimed = assertThrows(ConflictException.class,
                () -> service.claimResume("session-1", first.resumeRequestId(), "run-3"));
        assertEquals("USER_INPUT_ALREADY_RESUMED", claimed.getCode());
        assertTrue(assertThrows(ConflictException.class,
                () -> service.requireResume("session-1", first.resumeRequestId()))
                .getCode().equals("USER_INPUT_ALREADY_RESUMED"));
    }

    @Test
    public void releaseResumeClaimKeepsAnsweredAndAllowsRetry() {
        UserInputApplicationService service = service(true);
        repository.insert(pending("ui_retry", OWNER, OPTIONS, Instant.now().plusSeconds(600), true));
        UserInputAnswerResultDTO answered = service.answer("session-1", "ui_retry",
                new UserInputAnswerCommand("opt_1", null));

        service.claimResume("session-1", answered.resumeRequestId(), "run-2");
        assertTrue(assertThrows(ConflictException.class,
                () -> service.requireResume("session-1", answered.resumeRequestId()))
                .getCode().equals("USER_INPUT_ALREADY_RESUMED"));

        // 错误 runId 不能释放别人的认领。
        assertTrue(!service.releaseResumeClaim("ui_retry", "run-other"));
        assertTrue(service.releaseResumeClaim("ui_retry", "run-2"));

        UserInputRequestRecord released = repository.findByRequestId("ui_retry").orElseThrow();
        assertEquals(UserInputRequestStatuses.ANSWERED, released.getStatus());
        assertNotNull(service.requireResume("session-1", answered.resumeRequestId()));
        assertTrue(service.releaseResumeClaim("ui_retry", "run-2") == false);

        service.claimResume("session-1", answered.resumeRequestId(), "run-3");
        assertEquals("run-3", repository.findByRequestId("ui_retry").orElseThrow().getResumeRunId());
    }

    @Test
    public void expiredAndCancelledRequestsConflictWithoutResume() {
        UserInputApplicationService service = service(true);
        repository.insert(pending("ui_expired", OWNER, OPTIONS, Instant.now().minusSeconds(1), true));
        ConflictException expired = assertThrows(ConflictException.class,
                () -> service.answer("session-1", "ui_expired", new UserInputAnswerCommand("opt_1", null)));
        assertEquals("USER_INPUT_NOT_ANSWERABLE", expired.getCode());
        assertEquals(UserInputRequestStatuses.EXPIRED,
                repository.findByRequestId("ui_expired").orElseThrow().getStatus());

        repository.insert(pending("ui_cancelled", OWNER, OPTIONS, null, true));
        repository.casCancelByRunId("run-1");
        ConflictException cancelled = assertThrows(ConflictException.class,
                () -> service.answer("session-1", "ui_cancelled", new UserInputAnswerCommand("opt_1", null)));
        assertEquals("USER_INPUT_NOT_ANSWERABLE", cancelled.getCode());
    }

    @Test
    public void invalidAnswersAreRejected() {
        UserInputApplicationService service = service(true);
        repository.insert(pending("ui_1", OWNER, OPTIONS, null, true));

        assertThrows(BadRequestException.class,
                () -> service.answer("session-1", "ui_1", new UserInputAnswerCommand(null, "  ")));
        assertThrows(BadRequestException.class,
                () -> service.answer("session-1", "ui_1", new UserInputAnswerCommand("opt_missing", null)));

        repository.insert(pending("ui_no_text", OWNER, OPTIONS, null, false));
        assertThrows(BadRequestException.class,
                () -> service.answer("session-1", "ui_no_text", new UserInputAnswerCommand(null, "自由回答")));
        assertEquals(UserInputRequestStatuses.PENDING,
                repository.findByRequestId("ui_1").orElseThrow().getStatus());
    }

    @Test
    public void freeTextOnlyQuestionCanBeAnsweredWithoutOptions() {
        UserInputApplicationService service = service(true);
        repository.insert(pending("ui_text", OWNER, null, null, true));

        UserInputAnswerResultDTO result = service.answer("session-1", "ui_text",
                new UserInputAnswerCommand(null, "按月活跃用户"));

        assertEquals(UserInputRequestStatuses.ANSWERED, result.status());
        assertEquals("按月活跃用户",
                repository.findByRequestId("ui_text").orElseThrow().getAnswerText());
    }

    @Test
    public void crossUserAndDeletedSessionAreNotFound() {
        UserInputApplicationService service = service(true);
        repository.insert(pending("ui_other", "user-b", OPTIONS, null, true));

        assertThrows(ResourceAccessDeniedException.class,
                () -> service.answer("session-1", "ui_other", new UserInputAnswerCommand("opt_1", null)));

        SessionLedgerEntity deleted = session(OWNER);
        deleted.setDeletedAt(Instant.EPOCH);
        when(sessions.findBySessionId("session-1")).thenReturn(Optional.of(deleted));
        assertThrows(ResourceAccessDeniedException.class, () -> service.listByRun("run-1"));
    }

    @Test
    public void disabledFeatureRejectsAllEntrypoints() {
        UserInputApplicationService service = service(false);

        assertThrows(UserInputFeatureUnavailableException.class, () -> service.listByRun("run-1"));
        assertThrows(UserInputFeatureUnavailableException.class,
                () -> service.answer("session-1", "ui_1", new UserInputAnswerCommand(null, "x")));
        assertThrows(UserInputFeatureUnavailableException.class,
                () -> service.requireResume("session-1", "resume_1"));
    }

    @Test
    public void listByRunReturnsExpiredStatusAndOwnedOnly() {
        UserInputApplicationService service = service(true);
        repository.insert(pending("ui_1", OWNER, OPTIONS, Instant.now().minusSeconds(1), true));

        List<UserInputRequestDTO> listed = service.listByRun("run-1");

        assertEquals(1, listed.size());
        assertEquals(UserInputRequestStatuses.EXPIRED, listed.get(0).status());
        assertEquals(2, listed.get(0).options().size());
    }

    private UserInputApplicationService service(boolean enabled) {
        return new UserInputApplicationService(repository, runs, sessions, enabled);
    }

    private UserInputRequestRecord pending(String requestId, String userId, String optionsJson,
                                           Instant expiresAt, boolean allowFreeText) {
        UserInputRequestRecord record = new UserInputRequestRecord();
        record.setRequestId(requestId);
        record.setRunId("run-1");
        record.setSessionId("session-1");
        record.setUserId(userId);
        record.setToolCallId("call-1");
        record.setKind("QUESTION");
        record.setQuestion("用什么口径？");
        record.setOptionsJson(optionsJson);
        record.setAllowFreeText(allowFreeText);
        record.setStatus(UserInputRequestStatuses.PENDING);
        record.setExpiresAt(expiresAt);
        record.setCreatedAt(Instant.EPOCH);
        return record;
    }

    private RunLedgerEntity run(String userId) {
        return RunLedgerEntity.builder().runId("run-1").sessionId("session-1").requestId("request-1")
                .agentId("react-runtime").userId(userId).status("WAITING_USER_INPUT")
                .startedAt(Instant.EPOCH).build();
    }

    private SessionLedgerEntity session(String userId) {
        return SessionLedgerEntity.builder().sessionId("session-1").userId(userId).status("ACTIVE")
                .startedAt(Instant.EPOCH).lastActiveAt(Instant.EPOCH).build();
    }
}
