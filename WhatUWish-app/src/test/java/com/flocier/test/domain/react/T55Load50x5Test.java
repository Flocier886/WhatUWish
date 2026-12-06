package com.flocier.test.domain.react;

import com.flocier.domain.agent.runtime.agent.RunCancellationToken;
import com.flocier.domain.agent.runtime.agent.react.ReActToolBatchExecutor;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import org.junit.After;
import org.junit.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

/**
 * T-20261204-55 S3 组件级压测：50 用户 × 5 工具调用（快/慢混合），
 * 记录 in-flight 峰值、排队等待 P50/P95、拒绝/超时数。
 *
 * <p>边界：本用例只压 Java {@link ReActToolBatchExecutor} 的调度与配额；
 * 不经过 Python/DB/模型网关，不能替代全链路 HTTP 压测。</p>
 */
public class T55Load50x5Test {

    private static final int USERS = 50;
    private static final int CALLS_PER_USER = 5;
    private static final int MAX_CONCURRENCY = 64;

    private ReActToolBatchExecutor executor;

    @After
    public void tearDown() {
        if (executor != null) {
            executor.shutdown();
        }
    }

    @Test
    public void fiftyUsersTimesFiveToolCallsStayWithinBudgetAndReportLatency() throws Exception {
        executor = executor();
        AtomicInteger inFlight = new AtomicInteger();
        AtomicInteger peak = new AtomicInteger();
        long[] submittedAt = new long[USERS * CALLS_PER_USER];
        long[] queueWaitNanos = new long[submittedAt.length];

        List<CompletableFuture<ToolExecutionResult>> futures = new ArrayList<>(submittedAt.length);
        int index = 0;
        for (int user = 0; user < USERS; user++) {
            String userId = "load-user-" + user;
            String runId = "load-run-" + user;
            for (int call = 0; call < CALLS_PER_USER; call++) {
                int slot = index++;
                boolean slow = call % 2 == 1; // 快慢混合
                submittedAt[slot] = System.nanoTime();
                futures.add(executor.submit(new TestTask(userId, runId, "trace-" + user, null,
                        () -> {
                            int now = inFlight.incrementAndGet();
                            peak.accumulateAndGet(now, Math::max);
                            queueWaitNanos[slot] = System.nanoTime() - submittedAt[slot];
                            try {
                                Thread.sleep(slow ? 60L : 5L);
                            } finally {
                                inFlight.decrementAndGet();
                            }
                            return success("call-" + slot);
                        })));
            }
        }

        int rejected = 0;
        int timedOut = 0;
        for (CompletableFuture<ToolExecutionResult> future : futures) {
            ToolExecutionResult result = future.get(30, TimeUnit.SECONDS);
            if (!result.isSuccess()) {
                String code = result.getErrorCode();
                if (ReActToolBatchExecutor.QUEUE_FULL.equals(code)) rejected++;
                if (ReActToolBatchExecutor.QUEUE_TIMEOUT.equals(code)) timedOut++;
            }
        }

        long[] waitsMs = Arrays.stream(queueWaitNanos).map(n -> TimeUnit.NANOSECONDS.toMillis(n)).sorted().toArray();
        long p50 = waitsMs[(int) Math.floor(waitsMs.length * 0.50)];
        long p95 = waitsMs[(int) Math.min(waitsMs.length - 1, Math.floor(waitsMs.length * 0.95))];
        long maxWait = waitsMs[waitsMs.length - 1];
        Map<String, Object> snapshot = executor.metricsSnapshot(null, null, null, 10);
        System.out.println("[T55-LOAD] users=" + USERS + " calls=" + futures.size()
                + " maxConcurrency=" + MAX_CONCURRENCY + " peakInFlight=" + peak.get()
                + " queueWaitMsP50=" + p50 + " queueWaitMsP95=" + p95 + " queueWaitMsMax=" + maxWait
                + " rejected=" + rejected + " timedOut=" + timedOut
                + " activeAfter=" + snapshot.get("active") + " queueDepthAfter=" + snapshot.get("queueDepth"));

        assertEquals("总调用数", USERS * CALLS_PER_USER, futures.size());
        assertEquals("不应拒绝", 0, rejected);
        assertEquals("不应排队超时", 0, timedOut);
        assertTrue("in-flight 峰值不得超过全局并发上限，实际 " + peak.get(), peak.get() <= MAX_CONCURRENCY);
        assertEquals("压测结束后不应有 active", 0, ((Number) snapshot.get("active")).intValue());
        assertEquals("压测结束后队列应为空", 0, ((Number) snapshot.get("queueDepth")).intValue());
    }

    private ReActToolBatchExecutor executor() {
        ReActToolBatchExecutor created = new ReActToolBatchExecutor();
        ReflectionTestUtils.setField(created, "maxConcurrency", MAX_CONCURRENCY);
        ReflectionTestUtils.setField(created, "maxPerRun", 32);
        ReflectionTestUtils.setField(created, "maxPerUser", 32);
        ReflectionTestUtils.setField(created, "queueCapacity", 512);
        ReflectionTestUtils.setField(created, "queueTimeoutMs", 120_000L);
        return created;
    }

    private static ToolExecutionResult success(String callId) {
        return ToolExecutionResult.builder()
                .toolName("load_tool")
                .toolCallId(callId)
                .success(true)
                .status("success")
                .llmObservation("ok")
                .arguments(Map.of())
                .metadata(Map.of())
                .build();
    }

    private static final class TestTask implements ReActToolBatchExecutor.ToolTask {
        private final String userId;
        private final String runId;
        private final String traceId;
        private final RunCancellationToken token;
        private final Callable<ToolExecutionResult> action;

        private TestTask(String userId, String runId, String traceId,
                         RunCancellationToken token, Callable<ToolExecutionResult> action) {
            this.userId = userId;
            this.runId = runId;
            this.traceId = traceId;
            this.token = token;
            this.action = action;
        }

        @Override public String userId() { return userId; }
        @Override public String runId() { return runId; }
        @Override public String traceId() { return traceId; }
        @Override public RunCancellationToken cancellationToken() { return token; }
        @Override public ToolExecutionResult execute() throws Exception { return action.call(); }
        @Override public ToolExecutionResult cancelled() { return success("cancelled"); }
        @Override public ToolExecutionResult rejected(String code, String message) {
            return ToolExecutionResult.builder()
                    .toolName("load_tool")
                    .success(false)
                    .status("failed")
                    .errorCode(code)
                    .errorMessage(message)
                    .llmObservation(message)
                    .arguments(Map.of())
                    .metadata(Map.of())
                    .build();
        }
    }
}
