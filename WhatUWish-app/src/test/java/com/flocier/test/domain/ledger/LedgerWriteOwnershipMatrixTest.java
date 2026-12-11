package com.flocier.test.domain.ledger;

import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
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
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import org.junit.After;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;
import org.mockito.ArgumentMatchers;
import org.mockito.Mockito;

import java.time.Instant;

/**
 * T-20261211-133：Ledger 写侧归属矩阵（S6）。
 *
 * <p>覆盖 {@link LedgerRecordingService#recordRunStarted} 与
 * {@link LedgerRecordingService#recordRunFinished} 的 16 组身份/归属组合，重点证明：
 * 归属校验发生在任何 Run / 会话写入之前，拒绝路径零行变更；空归属 Run 回退会话归属
 * （与读侧一致），只有真正无会话的旧数据才仅 ADMIN 可写；无请求身份的内部链路保持原有
 * 放行语义，但不是 HTTP 用户可触发路径。</p>
 *
 * <p>测试使用真实 {@link LedgerRecordingService} + in-memory 仓储（spy 用于断言未发生写调用），
 * 每个用例显式 bind/clear {@link UserRequestContext}。</p>
 */
public class LedgerWriteOwnershipMatrixTest {

    private static final Instant FIXED_TIME = Instant.parse("2026-01-01T00:00:00Z");

    private Fixture fixture;

    @Before
    public void setUp() {
        UserRequestContext.clear();
        fixture = new Fixture();
    }

    @After
    public void tearDown() {
        UserRequestContext.clear();
    }

    /** #1：会话 A，Run 上下文用户 B，请求身份 B -> start/finish 拒绝且零写入、不隐式建 Run。 */
    @Test
    public void crossUserStartAndFinishAreDeniedWithZeroWrites() {
        bindUser("user-b");
        fixture.saveSession("sess-a", "user-a");
        fixture.clearWriteInvocations();

        assertDenied(() -> fixture.service.recordRunStarted(
                context("sess-a", "run-1", "user-b", "hello"), "agent-test", "test"));

        Assert.assertNull(fixture.runs.findByRunId("run-1").orElse(null));
        assertNoRunWrites();
        Assert.assertEquals(0, fixture.session("sess-a").getRunCount().intValue());

        // finish：无既有 Run 时同样不得先建 Run 再校验。
        assertDenied(() -> fixture.service.recordRunFinished(
                context("sess-a", "run-2", "user-b", "hello"), "FAILED", "boom", "E", "denied"));

        Assert.assertNull(fixture.runs.findByRunId("run-2").orElse(null));
        assertNoRunWrites();
        Assert.assertEquals(0, fixture.session("sess-a").getRunCount().intValue());
    }

    /** #2：AgentContext.userId=null，请求上下文 B -> 使用 B，拒绝（不得回落到 null 旁路）。 */
    @Test
    public void nullContextUserIdFallsBackToRequestIdentityAndIsDenied() {
        bindUser("user-b");
        fixture.saveSession("sess-a", "user-a");
        fixture.clearWriteInvocations();

        assertDenied(() -> fixture.service.recordRunStarted(
                context("sess-a", "run-1", null, "hello"), "agent-test", "test"));

        Assert.assertNull(fixture.runs.findByRunId("run-1").orElse(null));
        assertNoRunWrites();
        Assert.assertEquals(0, fixture.session("sess-a").getRunCount().intValue());
    }

    /** #3：AgentContext.userId 空白，请求上下文 B -> 视同未提供，使用 B 并拒绝。 */
    @Test
    public void blankContextUserIdFallsBackToRequestIdentityAndIsDenied() {
        bindUser("user-b");
        fixture.saveSession("sess-a", "user-a");
        fixture.clearWriteInvocations();

        assertDenied(() -> fixture.service.recordRunStarted(
                context("sess-a", "run-1", "   ", "hello"), "agent-test", "test"));

        Assert.assertNull(fixture.runs.findByRunId("run-1").orElse(null));
        assertNoRunWrites();
        Assert.assertEquals(0, fixture.session("sess-a").getRunCount().intValue());
    }

    /** #4：会话 A、Run 上下文用户 A、请求身份 A -> 正常写入，run.userId=A。 */
    @Test
    public void ownerCanStartAndFinishRun() {
        bindUser("user-a");
        AgentContext context = context("sess-a", "run-1", "user-a", "hello");

        fixture.service.recordRunStarted(context, "agent-test", "test");
        fixture.service.recordRunFinished(context, "COMPLETED", "done", null, null);

        Assert.assertEquals("user-a", fixture.session("sess-a").getUserId());
        Assert.assertEquals("user-a", fixture.run("run-1").getUserId());
        Assert.assertEquals("COMPLETED", fixture.run("run-1").getStatus());
        Assert.assertEquals(Integer.valueOf(1), fixture.session("sess-a").getRunCount());
    }

    /** #5：空归属（旧数据）会话，普通用户 -> 拒绝。 */
    @Test
    public void legacyNullOwnerSessionIsDeniedToNormalUser() {
        bindUser("user-a");
        fixture.saveSession("sess-legacy", null);
        fixture.clearWriteInvocations();

        assertDenied(() -> fixture.service.recordRunStarted(
                context("sess-legacy", "run-1", "user-a", "hello"), "agent-test", "test"));

        Assert.assertNull(fixture.runs.findByRunId("run-1").orElse(null));
        assertNoRunWrites();
        Assert.assertNull(fixture.session("sess-legacy").getUserId());
    }

    /** #6：空归属（旧数据）会话，ADMIN -> 允许，且不清洗旧数据归属。 */
    @Test
    public void legacyNullOwnerSessionIsWritableByAdmin() {
        bindAdmin("user-admin");
        fixture.saveSession("sess-legacy", null);

        fixture.service.recordRunStarted(
                context("sess-legacy", "run-1", "user-admin", "hello"), "agent-test", "test");

        Assert.assertNull(fixture.session("sess-legacy").getUserId());
        Assert.assertEquals("user-admin", fixture.run("run-1").getUserId());
        Assert.assertEquals(Integer.valueOf(1), fixture.session("sess-legacy").getRunCount());
    }

    /**
     * #7：无 AgentContext.userId 且请求上下文为空 -> 允许。
     *
     * <p>这是升级前/服务端内部链路（例如无请求身份的后台线程），不是 HTTP 用户可触发路径；
     * 一旦携带请求身份就按 #1/#2 拒绝。</p>
     */
    @Test
    public void systemInternalNullIdentityIsAllowedButNotUserTriggerable() {
        // 明确不 bind UserRequestContext：模拟无请求身份的系统内部线程。
        fixture.saveSession("sess-a", "user-a");

        fixture.service.recordRunStarted(
                context("sess-a", "run-1", null, "internal"), "agent-test", "internal");

        Assert.assertNull(fixture.run("run-1").getUserId());
        Assert.assertEquals("user-a", fixture.session("sess-a").getUserId());
        Assert.assertEquals(Integer.valueOf(1), fixture.session("sess-a").getRunCount());
    }

    /** #8：新会话 + 无身份 -> 创建 session.userId=null，保持既有隐式创建语义。 */
    @Test
    public void newSessionWithNullIdentityIsCreatedWithoutOwner() {
        // 明确不 bind UserRequestContext。
        fixture.service.recordRunStarted(
                context("sess-new", "run-1", null, "internal"), "agent-test", "internal");

        Assert.assertNotNull(fixture.session("sess-new"));
        Assert.assertNull(fixture.session("sess-new").getUserId());
        Assert.assertNotNull(fixture.run("run-1"));
        Assert.assertNull(fixture.run("run-1").getUserId());
    }

    /** #9：会话 A + 既有 Run.userId=A，请求 B -> finish 拒绝，Run 全字段与会话计数不变。 */
    @Test
    public void crossUserFinishIsDeniedBeforeRunOrSessionMutation() {
        bindUser("user-b");
        fixture.saveSession("sess-a", "user-a");
        fixture.saveRun("run-1", "sess-a", "user-a", "run:start:run-1", null);
        fixture.clearWriteInvocations();

        assertDenied(() -> fixture.service.recordRunFinished(
                context("sess-a", "run-1", "user-b", "hello"), "FAILED", "stolen", "E", "denied"));

        RunLedgerEntity run = fixture.run("run-1");
        Assert.assertEquals("RUNNING", run.getStatus());
        Assert.assertNull(run.getSummary());
        Assert.assertNull(run.getErrorCode());
        Assert.assertNull(run.getErrorMessage());
        Assert.assertNull(run.getFinishedAt());
        Assert.assertEquals(FIXED_TIME, run.getUpdatedAt());

        SessionLedgerEntity session = fixture.session("sess-a");
        Assert.assertEquals("ACTIVE", session.getStatus());
        Assert.assertEquals(0, session.getRunCount().intValue());
        Assert.assertEquals(0, session.getFinishedRunCount().intValue());
        Assert.assertEquals(0, session.getFailedRunCount().intValue());
        Assert.assertEquals(FIXED_TIME, session.getUpdatedAt());
        assertNoRunWrites();
    }

    /** #10：会话 A + 既有 Run.userId=A，请求 B -> 幂等 start 分支拒绝，queryText/updatedAt 不变。 */
    @Test
    public void crossUserIdempotentStartIsDeniedBeforeQueryTextBackfill() {
        bindUser("user-b");
        fixture.saveSession("sess-a", "user-a");
        fixture.saveRun("run-1", "sess-a", "user-a", "run:start:run-1", null);
        fixture.clearWriteInvocations();

        assertDenied(() -> fixture.service.recordRunStarted(
                context("sess-a", "run-1", "user-b", "leaked query"), "agent-test", "test"));

        RunLedgerEntity run = fixture.run("run-1");
        Assert.assertNull(run.getQueryText());
        Assert.assertEquals(FIXED_TIME, run.getUpdatedAt());
        Assert.assertEquals("RUNNING", run.getStatus());
        assertNoRunWrites();
    }

    /** #11：会话 A + 既有 Run.userId=null，普通用户 B -> 拒绝，Run 不变（空归属 Run 仅 ADMIN 可写）。 */
    @Test
    public void legacyNullOwnerRunIsDeniedToNormalUser() {
        bindUser("user-b");
        fixture.saveSession("sess-a", "user-a");
        fixture.saveRun("run-1", "sess-a", null, "run:finish:run-1", null);
        fixture.clearWriteInvocations();

        assertDenied(() -> fixture.service.recordRunFinished(
                context("sess-a", "run-1", "user-b", "hello"), "FAILED", "stolen", "E", "denied"));

        RunLedgerEntity run = fixture.run("run-1");
        Assert.assertNull(run.getUserId());
        Assert.assertEquals("RUNNING", run.getStatus());
        Assert.assertNull(run.getSummary());
        Assert.assertNull(run.getFinishedAt());
        Assert.assertEquals(FIXED_TIME, run.getUpdatedAt());
        assertNoRunWrites();
    }

    /**
     * #12：会话 A + 既有 Run.userId=null，ADMIN -> 拒绝。
     *
     * <p>空归属 Run 必须回退会话归属，与读侧 ownerOf / ArtifactOwnership 一致；
     * 会话 A 的 ADMIN 也不能写入，且 Run/会话零变化。</p>
     */
    @Test
    public void legacyNullOwnerRunInOwnedSessionIsDeniedToAdmin() {
        bindAdmin("user-admin");
        fixture.saveSession("sess-a", "user-a");
        fixture.saveRun("run-1", "sess-a", null, "run:finish:run-1", null);
        fixture.clearWriteInvocations();

        assertDenied(() -> fixture.service.recordRunFinished(
                context("sess-a", "run-1", "user-admin", "hello"), "COMPLETED", "legacy done", null, null));

        RunLedgerEntity run = fixture.run("run-1");
        Assert.assertNull(run.getUserId());
        Assert.assertEquals("RUNNING", run.getStatus());
        Assert.assertNull(run.getSummary());
        Assert.assertNull(run.getFinishedAt());
        Assert.assertEquals(FIXED_TIME, run.getUpdatedAt());

        SessionLedgerEntity session = fixture.session("sess-a");
        Assert.assertEquals("ACTIVE", session.getStatus());
        Assert.assertEquals(0, session.getRunCount().intValue());
        Assert.assertEquals(0, session.getFinishedRunCount().intValue());
        Assert.assertEquals(0, session.getFailedRunCount().intValue());
        Assert.assertEquals(FIXED_TIME, session.getUpdatedAt());
        assertNoRunWrites();
    }

    /** #13：无会话（sessionId 为空/null）+ 既有 Run.userId=null，ADMIN -> 允许（真正无归属旧数据）。 */
    @Test
    public void legacyNullOwnerRunWithoutSessionIsWritableByAdmin() {
        bindAdmin("user-admin");
        fixture.saveRun("run-1", null, null, "run:finish:run-1", null);

        fixture.service.recordRunFinished(
                context(null, "run-1", "user-admin", "hello"), "COMPLETED", "legacy done", null, null);

        RunLedgerEntity run = fixture.run("run-1");
        Assert.assertNull(run.getUserId());
        Assert.assertEquals("COMPLETED", run.getStatus());
        Assert.assertEquals("legacy done", run.getSummary());
        Assert.assertNull(fixture.session("sess-none"));
    }

    /** #14：会话 A + Run.userId=B（数据不一致），请求 B -> 拒绝；以会话归属为准。 */
    @Test
    public void sessionOwnerWinsOverInconsistentRunOwnerOnFinish() {
        bindUser("user-b");
        fixture.saveSession("sess-a", "user-a");
        fixture.saveRun("run-1", "sess-a", "user-b", "run:finish:run-1", null);
        fixture.clearWriteInvocations();

        assertDenied(() -> fixture.service.recordRunFinished(
                context("sess-a", "run-1", "user-b", "hello"), "COMPLETED", "should not win", null, null));

        RunLedgerEntity run = fixture.run("run-1");
        Assert.assertEquals("RUNNING", run.getStatus());
        Assert.assertNull(run.getSummary());
        Assert.assertNull(run.getFinishedAt());
        Assert.assertEquals(FIXED_TIME, run.getUpdatedAt());
        Assert.assertEquals("user-a", fixture.session("sess-a").getUserId());
        Assert.assertEquals(0, fixture.session("sess-a").getRunCount().intValue());
        assertNoRunWrites();
    }

    /**
     * #15：既有 Run 属于会话 A 且 userId=null；调用者 B 的 context.sessionId 是 B 自己的会话。
     * 幂等 start 与 finish 都必须按 Run 自身的会话 A 校验并拒绝，Run/会话零写入。
     */
    @Test
    public void blankOwnerRunCannotBeWrittenViaCallersOwnSessionOnStartOrFinish() {
        bindUser("user-b");
        fixture.saveSession("sess-a", "user-a");
        fixture.saveSession("sess-b", "user-b");
        fixture.saveRun("run-1", "sess-a", null, "run:start:run-1", null);
        fixture.clearWriteInvocations();

        // 幂等 start：不能因为 context.sessionId=B 的会话而放行他人 Run 的 queryText 回填。
        assertDenied(() -> fixture.service.recordRunStarted(
                context("sess-b", "run-1", "user-b", "leaked query"), "agent-test", "test"));

        // finish：同样必须按 Run 所在会话 A 校验。
        assertDenied(() -> fixture.service.recordRunFinished(
                context("sess-b", "run-1", "user-b", "hello"), "COMPLETED", "should not win", null, null));

        RunLedgerEntity run = fixture.run("run-1");
        Assert.assertNull(run.getQueryText());
        Assert.assertEquals("RUNNING", run.getStatus());
        Assert.assertNull(run.getSummary());
        Assert.assertNull(run.getFinishedAt());
        Assert.assertEquals(FIXED_TIME, run.getUpdatedAt());
        Assert.assertEquals(0, fixture.session("sess-a").getRunCount().intValue());
        Assert.assertEquals(0, fixture.session("sess-b").getRunCount().intValue());
        assertNoRunWrites();
    }

    /**
     * #16：既有 Run 属于会话 A 且 userId=null；调用者 ADMIN 的 context.sessionId 是 ADMIN 自己的会话。
     * 仍按 Run 所在会话 A 校验并拒绝（ADMIN 不能写他人会话），Run/会话零写入。
     */
    @Test
    public void blankOwnerRunCannotBeWrittenViaAdminsOwnSession() {
        bindAdmin("user-admin");
        fixture.saveSession("sess-a", "user-a");
        fixture.saveSession("sess-admin", "user-admin");
        fixture.saveRun("run-1", "sess-a", null, "run:start:run-1", null);
        fixture.clearWriteInvocations();

        assertDenied(() -> fixture.service.recordRunStarted(
                context("sess-admin", "run-1", "user-admin", "leaked query"), "agent-test", "test"));

        assertDenied(() -> fixture.service.recordRunFinished(
                context("sess-admin", "run-1", "user-admin", "hello"), "COMPLETED", "should not win", null, null));

        RunLedgerEntity run = fixture.run("run-1");
        Assert.assertNull(run.getQueryText());
        Assert.assertEquals("RUNNING", run.getStatus());
        Assert.assertNull(run.getSummary());
        Assert.assertNull(run.getFinishedAt());
        Assert.assertEquals(FIXED_TIME, run.getUpdatedAt());
        Assert.assertEquals(0, fixture.session("sess-a").getRunCount().intValue());
        Assert.assertEquals(0, fixture.session("sess-admin").getRunCount().intValue());
        assertNoRunWrites();
    }

    private void assertDenied(Runnable call) {
        try {
            call.run();
            Assert.fail("跨用户/旧数据越权写入必须抛 RESOURCE_NOT_FOUND");
        } catch (ResourceAccessDeniedException expected) {
            Assert.assertEquals("RESOURCE_NOT_FOUND", expected.getCode());
        }
    }

    private void assertNoRunWrites() {
        Mockito.verify(fixture.runs, Mockito.never()).save(ArgumentMatchers.any());
        Mockito.verify(fixture.runs, Mockito.never()).update(ArgumentMatchers.any());
        Mockito.verify(fixture.sessions, Mockito.never()).save(ArgumentMatchers.any());
        Mockito.verify(fixture.sessions, Mockito.never()).update(ArgumentMatchers.any());
    }

    private void bindUser(String userId) {
        UserRequestContext.bind(new AuthenticatedUser(userId, "auth-" + userId, UserRole.USER));
    }

    private void bindAdmin(String userId) {
        UserRequestContext.bind(new AuthenticatedUser(userId, "auth-" + userId, UserRole.ADMIN));
    }

    private AgentContext context(String sessionId, String runId, String contextUserId, String query) {
        AgentContext context = AgentContext.builder()
                .requestId("req-" + runId)
                .userId(contextUserId)
                .sessionId(sessionId)
                .traceId("trace-" + runId)
                .query(query)
                .build();
        context.setAttribute("runId", runId);
        return context;
    }

    private static final class Fixture {

        private final InMemorySessionLedgerRepository sessions =
                Mockito.spy(new InMemorySessionLedgerRepository());
        private final InMemoryRunLedgerRepository runs =
                Mockito.spy(new InMemoryRunLedgerRepository());
        private final LedgerRecordingService service = new LedgerRecordingService(
                sessions,
                runs,
                new InMemoryLlmInvocationLedgerRepository(),
                new InMemoryToolInvocationLedgerRepository(),
                new InMemoryArtifactLedgerRepository());

        private void saveSession(String sessionId, String userId) {
            sessions.save(SessionLedgerEntity.builder()
                    .sessionId(sessionId)
                    .userId(userId)
                    .agentId("agent-test")
                    .title("ownership")
                    .status("ACTIVE")
                    .runCount(0)
                    .finishedRunCount(0)
                    .failedRunCount(0)
                    .idempotencyKey("session:create:" + sessionId)
                    .startedAt(FIXED_TIME)
                    .lastActiveAt(FIXED_TIME)
                    .createdAt(FIXED_TIME)
                    .updatedAt(FIXED_TIME)
                    .build());
        }

        private void saveRun(String runId, String sessionId, String userId, String idempotencyKey, String queryText) {
            runs.save(RunLedgerEntity.builder()
                    .runId(runId)
                    .sessionId(sessionId)
                    .requestId("req-" + runId)
                    .traceId("trace-" + runId)
                    .agentId("agent-test")
                    .userId(userId)
                    .triggerSource("test")
                    .status("RUNNING")
                    .queryText(queryText)
                    .idempotencyKey(idempotencyKey)
                    .startedAt(FIXED_TIME)
                    .createdAt(FIXED_TIME)
                    .updatedAt(FIXED_TIME)
                    .build());
        }

        private void clearWriteInvocations() {
            Mockito.clearInvocations(sessions, runs);
        }

        private SessionLedgerEntity session(String sessionId) {
            return sessions.findBySessionId(sessionId).orElse(null);
        }

        private RunLedgerEntity run(String runId) {
            return runs.findByRunId(runId).orElse(null);
        }
    }
}
