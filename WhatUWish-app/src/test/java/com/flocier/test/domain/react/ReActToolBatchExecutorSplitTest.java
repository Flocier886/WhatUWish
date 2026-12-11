package com.flocier.test.domain.react;

import com.flocier.domain.agent.runtime.agent.RunCancellationToken;
import com.flocier.domain.agent.runtime.agent.react.ReActToolBatchExecutor;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import org.junit.After;
import org.junit.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

/**
 * T-20261211-123：拆分后的主类编排契约。
 *
 * <p>覆盖“批次 > 每 Run 配额”时不得超发，以及 shutdown 时排队任务取消。</p>
 */
public class ReActToolBatchExecutorSplitTest {

    private ReActToolBatchExecutor executor;

    @After
    public void tearDown() {
        if (executor != null) {
            executor.shutdown();
        }
    }

    @Test
    public void oversizedBatchMustNotExceedPerRunQuota() throws Exception {
        executor = executor(8, 2, 8, 16, 30_000L);
        AtomicInteger active = new AtomicInteger();
        AtomicInteger peak = new AtomicInteger();
        CountDownLatch firstTwoStarted = new CountDownLatch(2);
        CountDownLatch release = new CountDownLatch(1);
        List<CompletableFuture<ToolExecutionResult>> futures = new ArrayList<>();

        for (int index = 0; index < 5; index++) {
            int call = index;
            futures.add(executor.submit(new TestTask("user-a", "run-a", () -> {
                active.incrementAndGet();
                peak.accumulateAndGet(active.get(), Math::max);
                firstTwoStarted.countDown();
                release.await();
                active.decrementAndGet();
                return success("call-" + call);
            })));
        }

        assertTrue("前两个任务应已启动", firstTwoStarted.await(2, TimeUnit.SECONDS));
        assertEquals("每 Run 配额为 2，不得超发", 2, active.get());
        assertEquals(2, peak.get());
        assertEquals("超出配额的 3 个任务应排队", 3, queueDepth());

        release.countDown();
        for (CompletableFuture<ToolExecutionResult> future : futures) {
            assertTrue(future.get(5, TimeUnit.SECONDS).isSuccess());
        }
        assertEquals("峰值不得超过每 Run 配额", 2, peak.get());
    }

    @Test
    public void shutdownShouldCancelQueuedTaskWithStableCode() throws Exception {
        executor = executor(1, 8, 8, 8, 30_000L);
        CountDownLatch started = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        CompletableFuture<ToolExecutionResult> running = executor.submit(
                new TestTask("user-a", "run-a", () -> {
                    started.countDown();
                    release.await();
                    return success("running");
                }));
        assertTrue(started.await(2, TimeUnit.SECONDS));

        CompletableFuture<ToolExecutionResult> queued = executor.submit(
                new TestTask("user-a", "run-a", () -> success("queued")));
        executor.shutdown();

        ToolExecutionResult queuedResult = queued.get(2, TimeUnit.SECONDS);
        assertEquals("cancelled", queuedResult.getStatus());
        assertEquals("RUN_CANCELLED", queuedResult.getErrorCode());

        ToolExecutionResult runningResult = running.get(2, TimeUnit.SECONDS);
        assertEquals("cancelled", runningResult.getStatus());
        assertEquals(2L, totals().get("cancelled"));
    }

    private ReActToolBatchExecutor executor(int maxConcurrency, int maxPerRun, int maxPerUser,
                                            int queueCapacity, long queueTimeoutMs) {
        ReActToolBatchExecutor created = new ReActToolBatchExecutor();
        ReflectionTestUtils.setField(created, "maxConcurrency", maxConcurrency);
        ReflectionTestUtils.setField(created, "maxPerRun", maxPerRun);
        ReflectionTestUtils.setField(created, "maxPerUser", maxPerUser);
        ReflectionTestUtils.setField(created, "queueCapacity", queueCapacity);
        ReflectionTestUtils.setField(created, "queueTimeoutMs", queueTimeoutMs);
        return created;
    }

    private int queueDepth() {
        return ((Number) executor.metricsSnapshot(null, null, null, 1).get("queueDepth")).intValue();
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> totals() {
        return (Map<String, Object>) executor.metricsSnapshot(null, null, null, 1).get("totals");
    }

    private static ToolExecutionResult success(String callId) {
        return ToolExecutionResult.builder()
                .toolName("split_tool")
                .toolCallId(callId)
                .success(true)
                .status("success")
                .llmObservation("ok-" + callId)
                .arguments(Map.of())
                .metadata(Map.of())
                .build();
    }

    private static ToolExecutionResult cancelled() {
        return ToolExecutionResult.builder()
                .toolName("split_tool")
                .success(false)
                .status("cancelled")
                .errorCode("RUN_CANCELLED")
                .llmObservation("已取消，未执行。")
                .arguments(Map.of())
                .metadata(Map.of())
                .build();
    }

    private static final class TestTask implements ReActToolBatchExecutor.ToolTask {
        private final String userId;
        private final String runId;
        private final Callable<ToolExecutionResult> action;

        private TestTask(String userId, String runId, Callable<ToolExecutionResult> action) {
            this.userId = userId;
            this.runId = runId;
            this.action = action;
        }

        @Override public String userId() { return userId; }
        @Override public String runId() { return runId; }
        @Override public String traceId() { return "trace-" + runId; }
        @Override public RunCancellationToken cancellationToken() { return null; }
        @Override public ToolExecutionResult execute() throws Exception { return action.call(); }
        @Override public ToolExecutionResult cancelled() {
            return ReActToolBatchExecutorSplitTest.cancelled();
        }
        @Override public ToolExecutionResult rejected(String code, String message) {
            return cancelled();
        }
    }
}
