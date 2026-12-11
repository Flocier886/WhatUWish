package com.flocier.test.domain.userinput;

import com.flocier.application.agent.userinput.UserInputApplicationService;
import com.flocier.application.agent.userinput.UserInputFeatureUnavailableException;
import com.flocier.application.agent.userinput.UserInputRequestDTO;
import com.flocier.domain.agent.ledger.adapter.repository.IRunLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.ISessionLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.SessionLedgerEntity;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestRecord;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestStatuses;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryUserInputRequestRepository;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.UserRole;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** 会话级待答：多 Run 聚合、先问先答、过期/已回答过滤、跨用户与未知会话 404。 */
public class UserInputPendingBySessionServiceTest {

    private static final String OWNER = "user-a";
    private static final String SESSION = "session-1";

    private InMemoryUserInputRequestRepository repository;
    private ISessionLedgerRepository sessions;

    @Before
    public void setUp() {
        UserRequestContext.bind(new AuthenticatedUser(OWNER, "auth", UserRole.USER));
        repository = new InMemoryUserInputRequestRepository();
        sessions = mock(ISessionLedgerRepository.class);
        when(sessions.findBySessionId(SESSION)).thenReturn(Optional.of(session(OWNER)));
    }

    @After
    public void tearDown() {
        UserRequestContext.clear();
    }

    @Test
    public void aggregatesPendingAcrossRunsInCreatedOrder() {
        UserInputApplicationService service = service(true);
        Instant future = Instant.now().plusSeconds(600);
        repository.insert(pending("ui_later", "run-2", SESSION, OWNER,
                Instant.parse("2026-01-01T00:00:02Z"), future));
        repository.insert(pending("ui_earlier", "run-1", SESSION, OWNER,
                Instant.parse("2026-01-01T00:00:01Z"), future));

        List<UserInputRequestDTO> listed = service.listPendingBySession(SESSION);

        assertEquals(2, listed.size());
        assertEquals("ui_earlier", listed.get(0).requestId());
        assertEquals("run-1", listed.get(0).runId());
        assertEquals("ui_later", listed.get(1).requestId());
        assertEquals("run-2", listed.get(1).runId());
        assertEquals(SESSION, listed.get(0).sessionId());
    }

    @Test
    public void expiredAnsweredAndForeignSessionRowsAreExcludedButNullExpiryIsKept() {
        UserInputApplicationService service = service(true);
        repository.insert(pending("ui_pending", "run-1", SESSION, OWNER,
                Instant.parse("2026-01-01T00:00:01Z"), Instant.now().plusSeconds(600)));
        // expiresAt=NULL 表示不过期；必须仍然出现在会话级待答列表中。
        repository.insert(pending("ui_no_expiry", "run-2", SESSION, OWNER,
                Instant.parse("2026-01-01T00:00:02Z"), null));
        repository.insert(pending("ui_expired", "run-1", SESSION, OWNER,
                Instant.parse("2026-01-01T00:00:03Z"), Instant.now().minusSeconds(1)));
        UserInputRequestRecord answered = pending("ui_answered", "run-1", SESSION, OWNER,
                Instant.parse("2026-01-01T00:00:04Z"), Instant.now().plusSeconds(600));
        answered.setStatus(UserInputRequestStatuses.ANSWERED);
        repository.insert(answered);
        repository.insert(pending("ui_other_session", "run-9", "session-2", OWNER,
                Instant.parse("2026-01-01T00:00:05Z"), Instant.now().plusSeconds(600)));

        List<UserInputRequestDTO> listed = service.listPendingBySession(SESSION);

        assertEquals(2, listed.size());
        assertEquals("ui_pending", listed.get(0).requestId());
        assertEquals("ui_no_expiry", listed.get(1).requestId());
        assertEquals(UserInputRequestStatuses.PENDING, listed.get(1).status());
        assertEquals(null, listed.get(1).expiresAt());
    }

    @Test
    public void inMemoryRepositoryTreatsNullExpiryAsPendingAndUnexpired() {
        repository.insert(pending("ui_no_expiry_repo", "run-1", SESSION, OWNER,
                Instant.parse("2026-01-01T00:00:01Z"), null));
        repository.insert(pending("ui_expired_repo", "run-1", SESSION, OWNER,
                Instant.parse("2026-01-01T00:00:02Z"), Instant.now().minusSeconds(1)));

        List<UserInputRequestRecord> rows = repository.listPendingBySessionId(SESSION);

        assertEquals(1, rows.size());
        assertEquals("ui_no_expiry_repo", rows.get(0).getRequestId());
        assertEquals(null, rows.get(0).getExpiresAt());
    }

    @Test
    public void crossUserAndUnknownSessionAreNotFound() {
        UserInputApplicationService service = service(true);

        UserRequestContext.clear();
        UserRequestContext.bind(new AuthenticatedUser("user-b", "auth", UserRole.USER));
        assertThrows(ResourceAccessDeniedException.class, () -> service.listPendingBySession(SESSION));

        UserRequestContext.clear();
        UserRequestContext.bind(new AuthenticatedUser(OWNER, "auth", UserRole.USER));
        when(sessions.findBySessionId("missing")).thenReturn(Optional.empty());
        assertThrows(ResourceAccessDeniedException.class, () -> service.listPendingBySession("missing"));
    }

    @Test
    public void disabledFeatureRejectsSessionListing() {
        UserInputApplicationService service = service(false);
        assertThrows(UserInputFeatureUnavailableException.class,
                () -> service.listPendingBySession(SESSION));
    }

    private UserInputApplicationService service(boolean enabled) {
        return new UserInputApplicationService(repository, mock(IRunLedgerRepository.class), sessions, enabled);
    }

    private UserInputRequestRecord pending(String requestId, String runId, String sessionId, String userId,
                                           Instant createdAt, Instant expiresAt) {
        UserInputRequestRecord record = new UserInputRequestRecord();
        record.setRequestId(requestId);
        record.setRunId(runId);
        record.setSessionId(sessionId);
        record.setUserId(userId);
        record.setToolCallId("call-1");
        record.setKind("QUESTION");
        record.setQuestion("用什么口径？");
        record.setOptionsJson("[{\"id\":\"opt_1\",\"label\":\"按注册时间\"}]");
        record.setAllowFreeText(true);
        record.setStatus(UserInputRequestStatuses.PENDING);
        record.setCreatedAt(createdAt);
        record.setExpiresAt(expiresAt);
        return record;
    }

    private SessionLedgerEntity session(String userId) {
        return SessionLedgerEntity.builder().sessionId(SESSION).userId(userId).status("ACTIVE")
                .startedAt(Instant.EPOCH).lastActiveAt(Instant.EPOCH).build();
    }
}
