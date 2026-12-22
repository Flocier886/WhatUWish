package com.flocier.test.domain.ledger;

import com.flocier.domain.agent.ledger.model.entity.SessionLedgerEntity;
import com.flocier.domain.agent.ledger.service.LedgerRecordingService;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryArtifactLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryLlmInvocationLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryRunLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemorySessionLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryToolInvocationLedgerRepository;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.UserRole;
import org.junit.After;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;

import java.time.Instant;

/** 会话首次开始时用首条用户消息生成默认标题；用户改过的标题不再被覆盖。 */
public class SessionTitleDefaultTest {

    private static final String OWNER = "user-title";

    private final InMemorySessionLedgerRepository sessions = new InMemorySessionLedgerRepository();
    private final InMemoryRunLedgerRepository runs = new InMemoryRunLedgerRepository();
    private LedgerRecordingService recording;

    @Before
    public void setUp() {
        UserRequestContext.bind(new AuthenticatedUser(OWNER, "auth-title", UserRole.USER));
        recording = new LedgerRecordingService(sessions, runs,
                new InMemoryLlmInvocationLedgerRepository(), new InMemoryToolInvocationLedgerRepository(),
                new InMemoryArtifactLedgerRepository());
    }

    @After
    public void cleanup() {
        UserRequestContext.clear();
    }

    @Test
    public void firstMessageBecomesTitleWithLineBreaksCollapsed() {
        record("s-new", "第一行\n第二行\r\n第三行");

        Assert.assertEquals("第一行 第二行 第三行", title("s-new"));
    }

    @Test
    public void firstMessageIsTruncatedToMaximumLengthWithEllipsis() {
        String query = "问".repeat(130);

        record("s-long", query);

        String title = title("s-long");
        Assert.assertEquals(120, title.length());
        Assert.assertEquals("问".repeat(119) + "…", title);
    }

    @Test
    public void firstMessageWithinMaximumLengthIsNotTruncated() {
        String query = "问".repeat(120);

        record("s-fit", query);

        Assert.assertEquals(query, title("s-fit"));
    }

    @Test
    public void userRenamedTitleIsNotOverwrittenByLaterRuns() {
        sessions.save(session("s-renamed", "用户自定义标题"));
        record("s-renamed", "新的第一条消息");

        Assert.assertEquals("用户自定义标题", title("s-renamed"));
    }

    @Test
    public void blankExistingTitleIsFilledFromFirstMessage() {
        sessions.save(session("s-blank", "   "));
        record("s-blank", "补上的标题");

        Assert.assertEquals("补上的标题", title("s-blank"));
    }

    private void record(String sessionId, String query) {
        recording.recordRunStarted(AgentContext.builder()
                .sessionId(sessionId)
                .userId(OWNER)
                .requestId("req-" + sessionId + "-" + Instant.now().toEpochMilli())
                .query(query)
                .task(query)
                .build(), "react-runtime", "http");
    }

    private SessionLedgerEntity session(String sessionId, String title) {
        return SessionLedgerEntity.builder()
                .sessionId(sessionId)
                .userId(OWNER)
                .title(title)
                .status("ACTIVE")
                .startedAt(Instant.EPOCH)
                .lastActiveAt(Instant.EPOCH)
                .updatedAt(Instant.EPOCH)
                .runCount(0)
                .finishedRunCount(0)
                .failedRunCount(0)
                .idempotencyKey("session:create:" + sessionId)
                .build();
    }

    private String title(String sessionId) {
        return sessions.findBySessionId(sessionId).orElseThrow().getTitle();
    }
}
