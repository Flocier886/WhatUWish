package com.flocier.test.domain.ledger;

import com.flocier.domain.agent.ledger.reconcile.LedgerReconcilePort;
import com.flocier.domain.agent.ledger.reconcile.OrphanRunReconciler;
import com.flocier.domain.agent.ledger.reconcile.ReconcileReport;
import org.junit.Assert;
import org.junit.Test;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;

/** 启动对账器：宽限窗、分页、幂等、Z1→Z2 顺序、单条失败与会话重算。 */
public class OrphanRunReconcilerTest {

    private static final Instant NOW = Instant.parse("2026-12-10T00:00:00Z");

    @Test
    public void graceWindowOnlySettlesRunsStrictlyBeforeCutoff() {
        FakePort port = new FakePort();
        Instant cutoff = NOW.minus(Duration.ofMinutes(5));
        port.run(1, "t101-run-before", "t101-session", cutoff.minusMillis(1), "RUNNING");
        port.run(2, "t101-run-at-cutoff", "t101-session", cutoff, "RUNNING");
        port.session(1, "t101-session", 2, 0, 0, "ACTIVE");

        ReconcileReport report = new OrphanRunReconciler(port, 300, 500, 200).reconcile(NOW);

        Assert.assertEquals(1, report.getRunConverged());
        Assert.assertEquals("CANCELLED", port.runStatus("t101-run-before"));
        Assert.assertEquals(OrphanRunReconciler.ERROR_CODE_SERVER_RESTART,
                port.run("t101-run-before").errorCode);
        Assert.assertEquals("server restarted", port.run("t101-run-before").errorMessage);
        Assert.assertNotNull(port.run("t101-run-before").finishedAt);
        Assert.assertEquals("RUNNING", port.runStatus("t101-run-at-cutoff"));
        Assert.assertTrue(report.getErrors().isEmpty());
    }

    @Test
    public void paginationCoversAllOrphans() {
        FakePort port = new FakePort();
        for (int i = 1; i <= 5; i++) {
            port.run(i, "t101-page-run-" + i, "t101-page-session", NOW.minus(Duration.ofMinutes(10)), "RUNNING");
        }
        port.session(1, "t101-page-session", 5, 0, 0, "ACTIVE");

        ReconcileReport report = new OrphanRunReconciler(port, 300, 2, 5).reconcile(NOW);

        Assert.assertEquals(5, report.getRunConverged());
        for (int i = 1; i <= 5; i++) {
            Assert.assertEquals("CANCELLED", port.runStatus("t101-page-run-" + i));
        }
        Assert.assertEquals(3, port.runScanCalls);
    }

    @Test
    public void maxPagesIsHardCappedAt200() {
        FakePort port = new FakePort();
        for (int i = 1; i <= 201; i++) {
            port.run(i, "t101-cap-run-" + i, "t101-cap-session", NOW.minus(Duration.ofMinutes(10)), "RUNNING");
        }
        port.session(1, "t101-cap-session", 201, 0, 0, "ACTIVE");

        ReconcileReport report = new OrphanRunReconciler(port, 300, 1, 999).reconcile(NOW);

        Assert.assertEquals(200, report.getRunConverged());
        Assert.assertEquals("RUNNING", port.runStatus("t101-cap-run-201"));
    }

    @Test
    public void secondExecutionIsIdempotent() {
        FakePort port = new FakePort();
        port.run(1, "t101-idem-run", "t101-idem-session", NOW.minus(Duration.ofMinutes(10)), "RUNNING");
        port.tool(1, "t101-idem-tool", "t101-idem-run", NOW.minus(Duration.ofMinutes(9)), "RUNNING");
        port.session(1, "t101-idem-session", 9, 9, 9, "FAILED");

        OrphanRunReconciler reconciler = new OrphanRunReconciler(port, 300, 500, 200);
        ReconcileReport first = reconciler.reconcile(NOW);
        Assert.assertEquals(1, first.getRunConverged());
        Assert.assertEquals(1, first.getToolConverged());
        Assert.assertEquals(1, first.getSessionConverged());

        ReconcileReport second = reconciler.reconcile(NOW);

        Assert.assertEquals(0, second.getRunConverged());
        Assert.assertEquals(0, second.getToolConverged());
        Assert.assertEquals(0, second.getSessionConverged());
        Assert.assertTrue(second.getErrors().isEmpty());
        Assert.assertEquals("CANCELLED", port.runStatus("t101-idem-run"));
        Assert.assertEquals("ERROR", port.toolStatus("t101-idem-tool"));
    }

    @Test
    public void z1SettlesRunBeforeZ2ScansTools() {
        FakePort port = new FakePort();
        port.run(1, "t101-order-run", "t101-order-session", NOW.minus(Duration.ofMinutes(10)), "RUNNING");
        port.tool(1, "t101-order-tool", "t101-order-run", NOW.minus(Duration.ofMinutes(9)), "RUNNING");
        port.session(1, "t101-order-session", 1, 0, 0, "ACTIVE");

        ReconcileReport report = new OrphanRunReconciler(port, 300, 500, 200).reconcile(NOW);

        Assert.assertEquals(1, report.getRunConverged());
        Assert.assertEquals(1, report.getToolConverged());
        Assert.assertTrue(port.events.indexOf("cancel:t101-order-run")
                < port.events.indexOf("failTool:t101-order-tool"));
        Assert.assertEquals("parent run terminated", port.tool("t101-order-tool").errorMessage);
    }

    @Test
    public void singleRunFailureIsRecordedAndDoesNotAbortRemainingRows() {
        FakePort port = new FakePort();
        for (int i = 1; i <= 3; i++) {
            port.run(i, "t101-fail-run-" + i, "t101-fail-session", NOW.minus(Duration.ofMinutes(10)), "RUNNING");
        }
        port.session(1, "t101-fail-session", 3, 0, 0, "ACTIVE");
        port.failCancelRunIds.add("t101-fail-run-2");

        ReconcileReport report = new OrphanRunReconciler(port, 300, 500, 200).reconcile(NOW);

        Assert.assertEquals(2, report.getRunConverged());
        Assert.assertEquals(1, report.getErrors().size());
        Assert.assertTrue(report.getErrors().get(0).startsWith("run_settle#t101-fail-run-2"));
        Assert.assertEquals("CANCELLED", port.runStatus("t101-fail-run-1"));
        Assert.assertEquals("RUNNING", port.runStatus("t101-fail-run-2"));
        Assert.assertEquals("CANCELLED", port.runStatus("t101-fail-run-3"));
    }

    @Test
    public void sessionCountsAndStatusAreRecomputedFromRunLedger() {
        FakePort port = new FakePort();
        // 有计数漂移：以 run_ledger 为准重算为 3 / 1 / 1，最近一次 Run 为 CANCELLED -> ACTIVE。
        port.run(1, "t101-s1-run-1", "t101-s1", NOW.minus(Duration.ofHours(3)), "COMPLETED");
        port.run(2, "t101-s1-run-2", "t101-s1", NOW.minus(Duration.ofHours(2)), "FAILED");
        port.run(3, "t101-s1-run-3", "t101-s1", NOW.minus(Duration.ofHours(1)), "CANCELLED");
        port.session(1, "t101-s1", 7, 7, 7, "FAILED");

        // 另一会话最近一次 Run 失败 -> 会话状态 FAILED。
        port.run(4, "t101-s2-run-1", "t101-s2", NOW.minus(Duration.ofHours(3)), "COMPLETED");
        port.run(5, "t101-s2-run-2", "t101-s2", NOW.minus(Duration.ofHours(1)), "ERROR");
        port.session(2, "t101-s2", 0, 0, 0, "ACTIVE");

        ReconcileReport report = new OrphanRunReconciler(port, 300, 500, 200).reconcile(NOW);

        Assert.assertEquals(2, report.getSessionConverged());
        FakeSession s1 = port.session("t101-s1");
        Assert.assertEquals(3, s1.runCount);
        Assert.assertEquals(1, s1.finishedRunCount);
        Assert.assertEquals(1, s1.failedRunCount);
        Assert.assertEquals("ACTIVE", s1.status);

        FakeSession s2 = port.session("t101-s2");
        Assert.assertEquals(2, s2.runCount);
        Assert.assertEquals(1, s2.finishedRunCount);
        Assert.assertEquals(1, s2.failedRunCount);
        Assert.assertEquals("FAILED", s2.status);
    }

    @Test
    public void sessionStatusIsCorrectedEvenWhenCountsAlreadyMatch() {
        FakePort port = new FakePort();
        port.run(1, "t101-status-run", "t101-status", NOW.minus(Duration.ofHours(1)), "COMPLETED");
        port.session(1, "t101-status", 1, 1, 0, "FAILED");

        ReconcileReport report = new OrphanRunReconciler(port, 300, 500, 200).reconcile(NOW);

        Assert.assertEquals(1, report.getSessionConverged());
        Assert.assertEquals("COMPLETED", port.session("t101-status").status);
    }

    private static final class FakePort implements LedgerReconcilePort {

        private final Map<Long, FakeRun> runsById = new TreeMap<>();
        private final Map<String, FakeRun> runsByRunId = new LinkedHashMap<>();
        private final Map<Long, FakeTool> toolsById = new TreeMap<>();
        private final Map<String, FakeTool> toolsByInvocationId = new LinkedHashMap<>();
        private final Map<String, FakeSession> sessionsBySessionId = new LinkedHashMap<>();
        private final Set<String> failCancelRunIds = new HashSet<>();
        private final List<String> events = new ArrayList<>();
        private int runScanCalls;

        void run(long id, String runId, String sessionId, Instant startedAt, String status) {
            FakeRun run = new FakeRun(id, runId, sessionId, startedAt, status);
            runsById.put(id, run);
            runsByRunId.put(runId, run);
        }

        void tool(long id, String toolInvocationId, String runId, Instant startedAt, String status) {
            FakeTool tool = new FakeTool(id, toolInvocationId, runId, startedAt, status);
            toolsById.put(id, tool);
            toolsByInvocationId.put(toolInvocationId, tool);
        }

        void session(long id, String sessionId, int runCount, int finished, int failed, String status) {
            sessionsBySessionId.put(sessionId, new FakeSession(id, sessionId, runCount, finished, failed, status));
        }

        FakeRun run(String runId) {
            return runsByRunId.get(runId);
        }

        String runStatus(String runId) {
            return run(runId).status;
        }

        FakeTool tool(String toolInvocationId) {
            return toolsByInvocationId.get(toolInvocationId);
        }

        String toolStatus(String toolInvocationId) {
            return tool(toolInvocationId).status;
        }

        FakeSession session(String sessionId) {
            return sessionsBySessionId.get(sessionId);
        }

        @Override
        public List<RunningRun> findRunningRunsStartedBefore(Instant cutoff, long afterId, int limit) {
            runScanCalls++;
            events.add("scanRuns");
            return runsById.values().stream()
                    .filter(run -> "RUNNING".equals(run.status) && run.id > afterId)
                    .filter(run -> run.startedAt == null || run.startedAt.isBefore(cutoff))
                    .limit(limit)
                    .map(run -> new RunningRun(run.id, run.runId, run.sessionId, run.startedAt))
                    .toList();
        }

        @Override
        public int cancelRunningRun(String runId, String errorCode, String errorMessage,
                                    Instant finishedAt, Long durationMs) {
            if (failCancelRunIds.contains(runId)) {
                throw new IllegalStateException("simulated settle failure");
            }
            FakeRun run = runsByRunId.get(runId);
            events.add("cancel:" + runId);
            if (run == null || !"RUNNING".equals(run.status)) {
                return 0;
            }
            run.status = "CANCELLED";
            run.errorCode = errorCode;
            run.errorMessage = errorMessage;
            run.finishedAt = finishedAt;
            return 1;
        }

        @Override
        public List<RunningTool> findRunningToolsWithTerminalRun(Instant cutoff, long afterId, int limit) {
            events.add("scanTools");
            return toolsById.values().stream()
                    .filter(tool -> "RUNNING".equals(tool.status) && tool.id > afterId)
                    .filter(tool -> tool.startedAt == null || tool.startedAt.isBefore(cutoff))
                    .filter(tool -> {
                        FakeRun parent = runsByRunId.get(tool.runId);
                        return parent != null && TERMINAL_RUN_STATUSES.contains(parent.status);
                    })
                    .limit(limit)
                    .map(tool -> new RunningTool(tool.id, tool.toolInvocationId, tool.startedAt))
                    .toList();
        }

        @Override
        public int failRunningTool(String toolInvocationId, String errorCode, String errorMessage,
                                   Instant finishedAt) {
            FakeTool tool = toolsByInvocationId.get(toolInvocationId);
            events.add("failTool:" + toolInvocationId);
            if (tool == null || !"RUNNING".equals(tool.status)) {
                return 0;
            }
            tool.status = "ERROR";
            tool.errorCode = errorCode;
            tool.errorMessage = errorMessage;
            tool.finishedAt = finishedAt;
            return 1;
        }

        @Override
        public List<SessionMismatch> findSessionsWithAggregateMismatch(long afterId, int limit) {
            List<SessionMismatch> mismatches = new ArrayList<>();
            sessionsBySessionId.values().stream()
                    .sorted(Comparator.comparingLong(session -> session.id))
                    .filter(session -> session.id > afterId)
                    .forEach(session -> {
                        Aggregate aggregate = aggregate(session.sessionId);
                        String expectedStatus = expectedSessionStatus(aggregate.latestStatus);
                        boolean statusMismatch = !"ARCHIVED".equals(session.status)
                                && !Objects.equals(session.status, expectedStatus);
                        if (session.runCount != aggregate.runCount
                                || session.finishedRunCount != aggregate.finishedRunCount
                                || session.failedRunCount != aggregate.failedRunCount
                                || statusMismatch) {
                            mismatches.add(new SessionMismatch(session.id, session.sessionId));
                        }
                    });
            return mismatches.stream().limit(limit).toList();
        }

        @Override
        public SessionAggregate loadSessionRunAggregate(String sessionId) {
            if (!sessionsBySessionId.containsKey(sessionId)) {
                return null;
            }
            Aggregate aggregate = aggregate(sessionId);
            return new SessionAggregate(aggregate.runCount, aggregate.finishedRunCount,
                    aggregate.failedRunCount, aggregate.latestStatus);
        }

        @Override
        public int updateSessionRunAggregate(String sessionId, int runCount, int finishedRunCount,
                                             int failedRunCount, String status, Instant updatedAt) {
            FakeSession session = sessionsBySessionId.get(sessionId);
            if (session == null) {
                return 0;
            }
            boolean changed = session.runCount != runCount
                    || session.finishedRunCount != finishedRunCount
                    || session.failedRunCount != failedRunCount
                    || !Objects.equals(session.status, status);
            if (!changed) {
                return 0;
            }
            session.runCount = runCount;
            session.finishedRunCount = finishedRunCount;
            session.failedRunCount = failedRunCount;
            session.status = status;
            return 1;
        }

        private String expectedSessionStatus(String latestStatus) {
            if ("FAILED".equals(latestStatus) || "ERROR".equals(latestStatus)) {
                return "FAILED";
            }
            if ("COMPLETED".equals(latestStatus)) {
                return "COMPLETED";
            }
            return "ACTIVE";
        }

        private Aggregate aggregate(String sessionId) {
            int total = 0;
            int finished = 0;
            int failed = 0;
            FakeRun latest = null;
            for (FakeRun run : runsByRunId.values()) {
                if (!Objects.equals(sessionId, run.sessionId)) {
                    continue;
                }
                total++;
                if ("COMPLETED".equals(run.status)) {
                    finished++;
                }
                if ("FAILED".equals(run.status) || "ERROR".equals(run.status)) {
                    failed++;
                }
                if (latest == null || startedAfter(run, latest)) {
                    latest = run;
                }
            }
            return new Aggregate(total, finished, failed, latest == null ? null : latest.status);
        }

        private boolean startedAfter(FakeRun left, FakeRun right) {
            if (left.startedAt == null) {
                return false;
            }
            if (right.startedAt == null) {
                return true;
            }
            int compared = left.startedAt.compareTo(right.startedAt);
            return compared > 0 || (compared == 0 && left.runId.compareTo(right.runId) > 0);
        }
    }

    private static final Set<String> TERMINAL_RUN_STATUSES =
            Set.of("COMPLETED", "SUCCESS", "FAILED", "ERROR", "CANCELLED");

    private record Aggregate(int runCount, int finishedRunCount, int failedRunCount, String latestStatus) {
    }

    private static final class FakeRun {
        private final long id;
        private final String runId;
        private final String sessionId;
        private final Instant startedAt;
        private String status;
        private String errorCode;
        private String errorMessage;
        private Instant finishedAt;

        private FakeRun(long id, String runId, String sessionId, Instant startedAt, String status) {
            this.id = id;
            this.runId = runId;
            this.sessionId = sessionId;
            this.startedAt = startedAt;
            this.status = status;
        }
    }

    private static final class FakeTool {
        private final long id;
        private final String toolInvocationId;
        private final String runId;
        private final Instant startedAt;
        private String status;
        private String errorCode;
        private String errorMessage;
        private Instant finishedAt;

        private FakeTool(long id, String toolInvocationId, String runId, Instant startedAt, String status) {
            this.id = id;
            this.toolInvocationId = toolInvocationId;
            this.runId = runId;
            this.startedAt = startedAt;
            this.status = status;
        }
    }

    private static final class FakeSession {
        private final long id;
        private final String sessionId;
        private int runCount;
        private int finishedRunCount;
        private int failedRunCount;
        private String status;

        private FakeSession(long id, String sessionId, int runCount, int finishedRunCount,
                            int failedRunCount, String status) {
            this.id = id;
            this.sessionId = sessionId;
            this.runCount = runCount;
            this.finishedRunCount = finishedRunCount;
            this.failedRunCount = failedRunCount;
            this.status = status;
        }
    }
}
