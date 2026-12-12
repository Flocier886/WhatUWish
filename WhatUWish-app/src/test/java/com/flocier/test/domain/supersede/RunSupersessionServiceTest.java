package com.flocier.test.domain.supersede;

import com.flocier.application.agent.execute.AgentExecuteCommand;
import com.flocier.application.agent.runtimeevent.supersede.RunRevertResult;
import com.flocier.application.agent.runtimeevent.supersede.RunSessionMutex;
import com.flocier.application.agent.runtimeevent.supersede.RunSupersessionService;
import com.flocier.application.agent.runtimeevent.supersede.SupersedeConflictException;
import com.flocier.application.agent.runtimeevent.supersede.SupersedeMode;
import com.flocier.application.agent.runtimeevent.supersede.SupersedePreparation;
import com.flocier.application.agent.runtimeevent.supersede.SupersedeValidationException;
import com.flocier.domain.agent.ledger.adapter.repository.IRunLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerStats;
import com.flocier.domain.agent.ledger.model.entity.SessionLedgerEntity;
import com.flocier.domain.agent.runtime.event.RuntimeEventDraft;
import com.flocier.domain.agent.runtime.event.RuntimeEventMapper;
import com.flocier.domain.agent.runtime.event.RuntimeEventPublisher;
import com.flocier.domain.agent.runtime.event.RunSupersededPayload;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryRunLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemorySessionLedgerRepository;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRole;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import org.junit.Before;
import org.junit.Test;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.AbstractPlatformTransactionManager;
import org.springframework.transaction.support.DefaultTransactionStatus;

import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.concurrent.locks.ReentrantLock;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/** T-20261212-137：EDIT/REGENERATE/REVERT 状态矩阵、事务顺序与归属。 */
public class RunSupersessionServiceTest {

    private static final String SESSION = "session-1";
    private static final String OWNER = "user-1";
    private static final AuthenticatedUser USER = new AuthenticatedUser(OWNER, null, UserRole.USER);

    private InMemoryRunLedgerRepository runs;
    private InMemorySessionLedgerRepository sessions;
    private RecordingPublisher publisher;
    private RunSupersessionService service;

    @Before
    public void setUp() {
        runs = new InMemoryRunLedgerRepository();
        sessions = new InMemorySessionLedgerRepository();
        publisher = new RecordingPublisher();
        sessions.save(SessionLedgerEntity.builder()
                .sessionId(SESSION).userId(OWNER).startedAt(Instant.EPOCH)
                .lastActiveAt(Instant.EPOCH).build());
        service = new RunSupersessionService(runs, sessions, new RuntimeEventMapper(), publisher,
                new RunSessionMutex(), new NoOpTransactionManager());
    }

    @Test
    public void editMarksOldTailAndCreatesNewRunWithBidirectionalLink() {
        runs.save(run("run-1", "COMPLETED", 10, "old question"));

        SupersedePreparation prepared = service.prepare(command("run-2", "edited question"),
                "run-1", SupersedeMode.EDIT, USER);

        RunLedgerEntity oldRun = runs.findByRunId("run-1").orElseThrow();
        assertNotNull(oldRun.getSupersededAt());
        assertEquals("run-2", oldRun.getSupersededByRunId());
        assertEquals("EDIT", oldRun.getSupersedeMode());

        RunLedgerEntity newRun = runs.findByRunId("run-2").orElseThrow();
        assertEquals("run-1", newRun.getSupersedesRunId());
        assertEquals("edited question", newRun.getQueryText());
        assertEquals("RUNNING", newRun.getStatus());
        assertEquals("edited question", prepared.newRun().getQueryText());
        RunSupersededPayload payload = (RunSupersededPayload) prepared.eventDraft().getPayload();
        assertEquals("run-1", payload.getRunId());
        assertEquals("run-2", payload.getSupersededByRunId());
        assertTrue(publisher.drafts.isEmpty());
    }

    @Test
    public void regenerateCopiesOldQueryAndIgnoresIncomingMessage() {
        runs.save(run("run-1", "COMPLETED", 10, "original question"));

        service.prepare(command("run-2", null), "run-1", SupersedeMode.REGENERATE, USER);

        assertEquals("original question", runs.findByRunId("run-2").orElseThrow().getQueryText());
        assertEquals("REGENERATE", runs.findByRunId("run-1").orElseThrow().getSupersedeMode());
    }

    @Test
    public void nonTerminalRunIsRejected() {
        runs.save(run("run-1", "RUNNING", 10, "still running"));

        try {
            service.prepare(command("run-2", "edit"), "run-1", SupersedeMode.EDIT, USER);
            fail("expected conflict");
        } catch (SupersedeConflictException conflict) {
            assertEquals("SUPERSEDE_RUN_NOT_TERMINAL", conflict.getCode());
        }
        assertNull(runs.findByRunId("run-1").orElseThrow().getSupersededAt());
    }

    @Test
    public void nonTailRunIsRejected() {
        runs.save(run("run-1", "COMPLETED", 10, "first"));
        runs.save(run("run-2", "COMPLETED", 20, "second"));

        try {
            service.prepare(command("run-3", "edit first"), "run-1", SupersedeMode.EDIT, USER);
            fail("expected conflict");
        } catch (SupersedeConflictException conflict) {
            assertEquals("SUPERSEDE_NOT_TAIL", conflict.getCode());
            assertEquals("run-2", conflict.getTailRunId());
        }
        assertNull(runs.findByRunId("run-1").orElseThrow().getSupersededAt());
    }

    @Test
    public void alreadySupersededRunIsRejectedWithNewRunId() {
        RunLedgerEntity old = run("run-1", "COMPLETED", 10, "old");
        old.setSupersededAt(Instant.EPOCH.plusSeconds(30));
        old.setSupersededByRunId("run-newer");
        old.setSupersedeMode("EDIT");
        runs.save(old);

        try {
            service.prepare(command("run-2", "edit"), "run-1", SupersedeMode.EDIT, USER);
            fail("expected conflict");
        } catch (SupersedeConflictException conflict) {
            assertEquals("RUN_ALREADY_SUPERSEDED", conflict.getCode());
            assertEquals("run-newer", conflict.getSupersededByRunId());
        }
        assertNull(runs.findByRunId("run-2").orElse(null));
    }

    @Test
    public void blankEditMessageIsRejected() {
        runs.save(run("run-1", "COMPLETED", 10, "old"));

        try {
            service.prepare(command("run-2", "   "), "run-1", SupersedeMode.EDIT, USER);
            fail("expected validation");
        } catch (SupersedeValidationException validation) {
            assertEquals("SUPERSEDE_MESSAGE_REQUIRED", validation.getCode());
        }
        assertNull(runs.findByRunId("run-1").orElseThrow().getSupersededAt());
    }

    @Test
    public void crossUserRunIsTreatedAsNotFound() {
        runs.save(run("run-1", "COMPLETED", 10, "old", "other-user"));

        try {
            service.prepare(command("run-2", "edit"), "run-1", SupersedeMode.EDIT, USER);
            fail("expected 404");
        } catch (ResourceAccessDeniedException denied) {
            assertEquals("RESOURCE_NOT_FOUND", denied.getCode());
        }
    }

    @Test
    public void missingRunIsTreatedAsNotFound() {
        try {
            service.prepare(command("run-2", "edit"), "missing", SupersedeMode.EDIT, USER);
            fail("expected 404");
        } catch (ResourceAccessDeniedException denied) {
            assertEquals("RESOURCE_NOT_FOUND", denied.getCode());
        }
    }

    @Test
    public void failedNewRunInsertDoesNotMarkOldRun() {
        InMemoryRunLedgerRepository delegate = new InMemoryRunLedgerRepository();
        delegate.save(run("run-1", "COMPLETED", 10, "old"));
        RunSupersessionService failing = new RunSupersessionService(new FailingSaveRunRepository(delegate),
                sessions, new RuntimeEventMapper(), publisher, new RunSessionMutex(), new NoOpTransactionManager());

        try {
            failing.prepare(command("run-2", "edit"), "run-1", SupersedeMode.EDIT, USER);
            fail("expected insert failure");
        } catch (IllegalStateException expected) {
            assertEquals("insert failed", expected.getMessage());
        }
        assertNull(delegate.findByRunId("run-1").orElseThrow().getSupersededAt());
        assertNull(delegate.findByRunId("run-2").orElse(null));
    }

    @Test
    public void revertHidesTargetAndAllLaterActiveRuns() {
        runs.save(run("run-1", "COMPLETED", 10, "first"));
        runs.save(run("run-2", "COMPLETED", 20, "second"));
        runs.save(run("run-3", "COMPLETED", 30, "third"));

        RunRevertResult result = service.revert("run-2", "回到第二问", USER);

        assertEquals(List.of("run-2", "run-3"), result.revertedRunIds());
        assertEquals(2, result.count());
        assertNull(runs.findByRunId("run-1").orElseThrow().getSupersededAt());
        assertNotNull(runs.findByRunId("run-2").orElseThrow().getSupersededAt());
        assertNull(runs.findByRunId("run-2").orElseThrow().getSupersededByRunId());
        assertEquals("REVERT", runs.findByRunId("run-2").orElseThrow().getSupersedeMode());
        assertNotNull(runs.findByRunId("run-3").orElseThrow().getSupersededAt());
        assertEquals(2, publisher.drafts.size());
    }

    @Test
    public void revertSkipsAlreadySupersededLaterRuns() {
        runs.save(run("run-1", "COMPLETED", 10, "first"));
        runs.save(run("run-2", "COMPLETED", 20, "second"));
        RunLedgerEntity alreadyHidden = run("run-3", "COMPLETED", 30, "third");
        alreadyHidden.setSupersededAt(Instant.EPOCH.plusSeconds(40));
        alreadyHidden.setSupersedeMode("REVERT");
        runs.save(alreadyHidden);

        RunRevertResult result = service.revert("run-2", null, USER);

        assertEquals(List.of("run-2"), result.revertedRunIds());
        assertEquals(1, result.count());
    }

    @Test
    public void revertRejectsNonTerminalTarget() {
        runs.save(run("run-1", "WAITING_USER_INPUT", 10, "waiting"));

        try {
            service.revert("run-1", null, USER);
            fail("expected conflict");
        } catch (SupersedeConflictException conflict) {
            assertEquals("SUPERSEDE_RUN_NOT_TERMINAL", conflict.getCode());
        }
    }

    @Test
    public void revertRejectsAlreadySupersededTarget() {
        RunLedgerEntity old = run("run-1", "COMPLETED", 10, "old");
        old.setSupersededAt(Instant.EPOCH.plusSeconds(20));
        old.setSupersededByRunId("run-2");
        old.setSupersedeMode("EDIT");
        runs.save(old);

        try {
            service.revert("run-1", null, USER);
            fail("expected conflict");
        } catch (SupersedeConflictException conflict) {
            assertEquals("RUN_ALREADY_SUPERSEDED", conflict.getCode());
            assertEquals("run-2", conflict.getSupersededByRunId());
        }
    }

    @Test
    public void revertCrossUserTargetIsTreatedAsNotFound() {
        runs.save(run("run-1", "COMPLETED", 10, "old", "other-user"));

        try {
            service.revert("run-1", null, USER);
            fail("expected 404");
        } catch (ResourceAccessDeniedException denied) {
            assertEquals("RESOURCE_NOT_FOUND", denied.getCode());
        }
    }

    @Test
    public void preparePublishesOnlyAfterCallerInvokesPublish() {
        runs.save(run("run-1", "COMPLETED", 10, "old"));

        SupersedePreparation prepared = service.prepare(command("run-2", "new"), "run-1",
                SupersedeMode.EDIT, USER);
        assertTrue(publisher.drafts.isEmpty());

        service.publishPrepared(prepared);
        assertEquals(1, publisher.drafts.size());
        RunSupersededPayload payload = (RunSupersededPayload) publisher.drafts.get(0).getPayload();
        assertEquals("run-1", payload.getRunId());
        assertEquals("run-2", payload.getSupersededByRunId());
        assertEquals("EDIT", payload.getMode());
        assertEquals("run-2", publisher.drafts.get(0).getRunId());
    }

    /**
     * 不变量：prepare 的事务提交阶段必须仍然持有会话锁，否则并发 revert/edit 可插入提交窗口。
     * 用一个在 commit() 内另起线程 tryLock 的事务管理器机械证明，而不是靠注释。
     */
    @Test
    public void prepareKeepsSessionLockHeldUntilTransactionCommitFinishes() {
        runs.save(run("run-1", "COMPLETED", 10, "old"));
        RunSessionMutex mutex = new RunSessionMutex();
        LockProbeTransactionManager transactionManager = new LockProbeTransactionManager(mutex, SESSION);
        RunSupersessionService locked = new RunSupersessionService(runs, sessions,
                new RuntimeEventMapper(), publisher, mutex, transactionManager);

        locked.prepare(command("run-2", "new"), "run-1", SupersedeMode.EDIT, USER);

        assertTrue("commit() must have been invoked", transactionManager.commitEntered);
        assertNull("probe thread failed", transactionManager.probeFailure);
        assertFalse("session lock must still be held during commit",
                transactionManager.lockAcquiredDuringCommit);
    }

    /** 同一条不变量的 REVERT 分支；同时证明 publishAfterCommit 在提交之后才真正发布。 */
    @Test
    public void revertKeepsSessionLockHeldUntilCommitAndPublishesAfterCommit() {
        runs.save(run("run-1", "COMPLETED", 10, "old"));
        RunSessionMutex mutex = new RunSessionMutex();
        LockProbeTransactionManager transactionManager = new LockProbeTransactionManager(mutex, SESSION);
        CommitAwarePublisher commitAwarePublisher = new CommitAwarePublisher(transactionManager);
        RunSupersessionService locked = new RunSupersessionService(runs, sessions,
                new RuntimeEventMapper(), commitAwarePublisher, mutex, transactionManager);

        RunRevertResult result = locked.revert("run-1", "回到提问前", USER);

        assertEquals(1, result.count());
        assertTrue("commit() must have been invoked", transactionManager.commitEntered);
        assertNull("probe thread failed", transactionManager.probeFailure);
        assertFalse("session lock must still be held during commit",
                transactionManager.lockAcquiredDuringCommit);
        assertEquals(1, commitAwarePublisher.drafts.size());
        assertTrue("RUN_SUPERSEDED must publish after commit, not inline in the transaction",
                commitAwarePublisher.publishedAfterCommit);
    }

    /**
     * 同一尾部 Run 的两个并发 EDIT：会话锁串行化，只有一个成功，另一个 409
     * RUN_ALREADY_SUPERSEDED，且账本里恰好只有一个新 Run 行。
     */
    @Test
    public void concurrentEditsOfSameTailCreateExactlyOneNewRun() throws Exception {
        runs.save(run("run-1", "COMPLETED", 10, "old question"));
        RunSessionMutex mutex = new RunSessionMutex();
        RunSupersessionService concurrent = new RunSupersessionService(runs, sessions,
                new RuntimeEventMapper(), publisher, mutex, new NoOpTransactionManager());
        CyclicBarrier barrier = new CyclicBarrier(2);
        CountDownLatch done = new CountDownLatch(2);
        AtomicReference<SupersedePreparation> succeeded = new AtomicReference<>();
        AtomicReference<Throwable> failed = new AtomicReference<>();

        Thread first = new Thread(() -> runConcurrentEdit(concurrent, "run-2", barrier, done, succeeded, failed));
        Thread second = new Thread(() -> runConcurrentEdit(concurrent, "run-3", barrier, done, succeeded, failed));
        first.start();
        second.start();

        assertTrue("both edits must finish", done.await(10, TimeUnit.SECONDS));
        assertNotNull("exactly one edit must succeed", succeeded.get());
        assertNotNull("exactly one edit must fail", failed.get());
        assertTrue("failure must be a supersede conflict, was " + failed.get(),
                failed.get() instanceof SupersedeConflictException);
        assertEquals("RUN_ALREADY_SUPERSEDED", ((SupersedeConflictException) failed.get()).getCode());

        List<RunLedgerEntity> sessionRuns = runs.findBySessionIdIncludingSuperseded(SESSION, Integer.MAX_VALUE);
        List<RunLedgerEntity> created = sessionRuns.stream()
                .filter(run -> "run-1".equals(run.getSupersedesRunId())).toList();
        assertEquals("only one new run may be created", 1, created.size());
        assertEquals(1, sessionRuns.stream().filter(run -> "run-1".equals(run.getRunId())).count());
        RunLedgerEntity oldRun = runs.findByRunId("run-1").orElseThrow();
        assertEquals(created.get(0).getRunId(), oldRun.getSupersededByRunId());
    }

    /**
     * REVERT 与 EDIT 并发：会话锁保证两者串行，只能有一个成功，账本状态必须自洽：
     * 要么 EDIT 成功（旧 Run 有 supersededBy），要么 REVERT 成功（旧 Run 无 supersededBy、无新 Run）。
     */
    @Test
    public void concurrentRevertAndEditOnSameTailSerializeWithoutContradiction() throws Exception {
        runs.save(run("run-1", "COMPLETED", 10, "old question"));
        RunSessionMutex mutex = new RunSessionMutex();
        RunSupersessionService concurrent = new RunSupersessionService(runs, sessions,
                new RuntimeEventMapper(), publisher, mutex, new NoOpTransactionManager());
        CyclicBarrier barrier = new CyclicBarrier(2);
        CountDownLatch done = new CountDownLatch(2);
        AtomicReference<Object> succeeded = new AtomicReference<>();
        AtomicReference<Throwable> failed = new AtomicReference<>();

        Thread edit = new Thread(() -> {
            try {
                barrier.await(5, TimeUnit.SECONDS);
                succeeded.set(concurrent.prepare(command("run-2", "edited"), "run-1",
                        SupersedeMode.EDIT, USER));
            } catch (Throwable failure) {
                failed.set(failure);
            } finally {
                done.countDown();
            }
        });
        Thread revert = new Thread(() -> {
            try {
                barrier.await(5, TimeUnit.SECONDS);
                succeeded.set(concurrent.revert("run-1", null, USER));
            } catch (Throwable failure) {
                failed.set(failure);
            } finally {
                done.countDown();
            }
        });
        edit.start();
        revert.start();

        assertTrue("both operations must finish", done.await(10, TimeUnit.SECONDS));
        assertNotNull("exactly one operation must succeed", succeeded.get());
        assertNotNull("exactly one operation must fail", failed.get());
        assertTrue("failure must be a supersede conflict, was " + failed.get(),
                failed.get() instanceof SupersedeConflictException);
        assertEquals("RUN_ALREADY_SUPERSEDED", ((SupersedeConflictException) failed.get()).getCode());

        RunLedgerEntity oldRun = runs.findByRunId("run-1").orElseThrow();
        assertNotNull(oldRun.getSupersededAt());
        if (succeeded.get() instanceof SupersedePreparation) {
            RunLedgerEntity newRun = runs.findByRunId("run-2").orElseThrow();
            assertEquals("run-2", oldRun.getSupersededByRunId());
            assertEquals("EDIT", oldRun.getSupersedeMode());
            assertEquals("run-1", newRun.getSupersedesRunId());
        } else {
            assertTrue(succeeded.get() instanceof RunRevertResult);
            assertNull("REVERT must not point at a new run", oldRun.getSupersededByRunId());
            assertEquals("REVERT", oldRun.getSupersedeMode());
            assertNull("REVERT must not create a new run", runs.findByRunId("run-2").orElse(null));
        }
    }

    private void runConcurrentEdit(RunSupersessionService concurrent, String newRunId, CyclicBarrier barrier,
                                   CountDownLatch done, AtomicReference<SupersedePreparation> succeeded,
                                   AtomicReference<Throwable> failed) {
        try {
            barrier.await(5, TimeUnit.SECONDS);
            succeeded.set(concurrent.prepare(command(newRunId, "edited " + newRunId), "run-1",
                    SupersedeMode.EDIT, USER));
        } catch (Throwable failure) {
            failed.set(failure);
        } finally {
            done.countDown();
        }
    }

    private RunLedgerEntity run(String runId, String status, long startedEpochSecond, String query) {
        return run(runId, status, startedEpochSecond, query, OWNER);
    }

    private RunLedgerEntity run(String runId, String status, long startedEpochSecond, String query, String userId) {
        return RunLedgerEntity.builder()
                .runId(runId)
                .sessionId(SESSION)
                .requestId("request-" + runId)
                .agentId("react-runtime")
                .userId(userId)
                .status(status)
                .queryText(query)
                .startedAt(Instant.EPOCH.plusSeconds(startedEpochSecond))
                .createdAt(Instant.EPOCH.plusSeconds(startedEpochSecond))
                .updatedAt(Instant.EPOCH.plusSeconds(startedEpochSecond))
                .ext(new LinkedHashMap<>())
                .build();
    }

    private AgentExecuteCommand command(String runId, String message) {
        return AgentExecuteCommand.builder()
                .aiAgentId("react-runtime")
                .sessionId(SESSION)
                .userId(OWNER)
                .requestId("request-" + runId)
                .runId(runId)
                .message(message)
                .build();
    }

    private static final class RecordingPublisher implements RuntimeEventPublisher {
        private final List<RuntimeEventDraft> drafts = new ArrayList<>();

        @Override
        public void publish(RuntimeEventDraft draft) {
            drafts.add(draft);
        }
    }

    /** 只提供事务回调，不做任何持久化隔离；用于不关心提交时序的既有矩阵测试。 */
    private static final class NoOpTransactionManager extends AbstractPlatformTransactionManager {
        @Override
        protected Object doGetTransaction() {
            return new Object();
        }

        @Override
        protected void doBegin(Object transaction, TransactionDefinition definition) {
        }

        @Override
        protected void doCommit(DefaultTransactionStatus status) {
        }

        @Override
        protected void doRollback(DefaultTransactionStatus status) {
        }
    }

    /**
     * 在 commit() 内部另起线程 tryLock 同一会话锁。
     * 若锁在提交前已被释放，探测线程会成功持锁并记录 lockAcquiredDuringCommit=true。
     * Spring 的 AbstractPlatformTransactionManager 会激活事务同步，因此 publishAfterCommit
     * 走的就是生产路径的 afterCommit 回调。
     */
    private static final class LockProbeTransactionManager extends AbstractPlatformTransactionManager {
        private final ReentrantLock sessionLock;
        private final CountDownLatch probeFinished = new CountDownLatch(1);
        private volatile boolean commitEntered;
        private volatile boolean committed;
        private volatile boolean lockAcquiredDuringCommit;
        private volatile Throwable probeFailure;

        private LockProbeTransactionManager(RunSessionMutex mutex, String sessionId) {
            this.sessionLock = mutex.lockFor(sessionId);
        }

        @Override
        protected Object doGetTransaction() {
            return new Object();
        }

        @Override
        protected void doBegin(Object transaction, TransactionDefinition definition) {
        }

        @Override
        protected void doCommit(DefaultTransactionStatus status) {
            commitEntered = true;
            Thread probe = new Thread(() -> {
                boolean acquired = sessionLock.tryLock();
                lockAcquiredDuringCommit = acquired;
                try {
                    if (acquired) {
                        sessionLock.unlock();
                    }
                } finally {
                    probeFinished.countDown();
                }
            }, "commit-lock-probe");
            probe.start();
            try {
                if (!probeFinished.await(5, TimeUnit.SECONDS)) {
                    probeFailure = new AssertionError("lock probe timed out");
                }
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                probeFailure = interrupted;
            }
            committed = true;
        }

        @Override
        protected void doRollback(DefaultTransactionStatus status) {
        }

        private boolean isCommitted() {
            return committed;
        }
    }

    /** 验证默认 publishAfterCommit：只有 commit 之后才真正调用 publish。 */
    private static final class CommitAwarePublisher implements RuntimeEventPublisher {
        private final List<RuntimeEventDraft> drafts = new ArrayList<>();
        private final LockProbeTransactionManager transactionManager;
        private volatile boolean publishedAfterCommit;

        private CommitAwarePublisher(LockProbeTransactionManager transactionManager) {
            this.transactionManager = transactionManager;
        }

        @Override
        public void publish(RuntimeEventDraft draft) {
            drafts.add(draft);
            publishedAfterCommit = transactionManager.isCommitted();
        }
    }

    /** 只让新 Run 插入失败；其余读写委托给真实内存仓储。 */
    private static final class FailingSaveRunRepository implements IRunLedgerRepository {
        private final InMemoryRunLedgerRepository delegate;

        private FailingSaveRunRepository(InMemoryRunLedgerRepository delegate) {
            this.delegate = delegate;
        }

        @Override
        public void save(RunLedgerEntity entity) {
            throw new IllegalStateException("insert failed");
        }

        @Override
        public void update(RunLedgerEntity entity) {
            delegate.update(entity);
        }

        @Override
        public Optional<RunLedgerEntity> findByRunId(String runId) {
            return delegate.findByRunId(runId);
        }

        @Override
        public Optional<RunLedgerEntity> findByRequestId(String requestId) {
            return delegate.findByRequestId(requestId);
        }

        @Override
        public Optional<RunLedgerEntity> findByIdempotencyKey(String idempotencyKey) {
            return delegate.findByIdempotencyKey(idempotencyKey);
        }

        @Override
        public List<RunLedgerEntity> findBySessionId(String sessionId, Instant cursorStartedAt, String cursorRunId,
                                                     Integer limit) {
            return delegate.findBySessionId(sessionId, cursorStartedAt, cursorRunId, limit);
        }

        @Override
        public List<RunLedgerEntity> findActiveBySessionId(String sessionId, Instant cursorStartedAt,
                                                           String cursorRunId, Integer limit) {
            return delegate.findActiveBySessionId(sessionId, cursorStartedAt, cursorRunId, limit);
        }

        @Override
        public RunLedgerStats countBySessionId(String sessionId) {
            return delegate.countBySessionId(sessionId);
        }

        @Override
        public List<RunLedgerEntity> findByTraceId(String traceId, Integer limit) {
            return delegate.findByTraceId(traceId, limit);
        }
    }
}
