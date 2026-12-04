package com.flocier.test.domain.react;

import com.flocier.domain.agent.runtime.agent.RunCancellationToken;
import com.flocier.domain.agent.runtime.agent.react.ReActToolBatchExecutor;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import org.junit.After;
import org.junit.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/** T-51 S2：全局/每用户/每 Run 并发、有界队列、排队超时、拒绝、取消与指标。 */
public class ReActToolBatchExecutorCapacityTest {

    private ReActToolBatchExecutor executor;

    @After
    public void tearDown() {
        if (executor != null) {
            executor.shutdown();
        }
    }

    @Test
    public void shouldCapGlobalConcurrencyAndReportActive() throws Exception {
        executor = executor(2, 4, 8, 16, 30_000L);
        CountDownLatch release = new CountDownLatch(1);
        List<CompletableFuture<ToolExecutionResult>> futures = new ArrayList<>();
        for (int index = 0; index < 5; index++) {
            int call = index;
            futures.add(executor.submit(new TestTask("user-a", "run-a", "trace-a", null,
                    () -> {
                        await(release);
                        return success("call-" + call);
                    })));
        }
        awaitTrue(() -> active() == 2, 2_000L);
        assertEquals(2, active());
        assertEquals(3, queueDepth());

        release.countDown();
        for (CompletableFuture<ToolExecutionResult> future : futures) {
            assertTrue(future.get(3, TimeUnit.SECONDS).isSuccess());
        }
        awaitTrue(() -> active() == 0, 2_000L);
    }

    @Test
    public void shouldStartUserBWhileUserAStillHasQueuedTools() throws Exception {
        executor = executor(2, 4, 8, 64, 30_000L);
        CountDownLatch releaseA1 = new CountDownLatch(1);
        CountDownLatch releaseA2 = new CountDownLatch(1);
        CountDownLatch releaseB1 = new CountDownLatch(1);
        List<String> startOrder = Collections.synchronizedList(new ArrayList<>());

        CompletableFuture<ToolExecutionResult> a1 = executor.submit(new TestTask("user-a", "run-a", "trace-a", null,
                () -> { startOrder.add("a1"); await(releaseA1); return success("a1"); }));
        awaitTrue(() -> startOrder.contains("a1"), 2_000L);
        CompletableFuture<ToolExecutionResult> a2 = executor.submit(new TestTask("user-a", "run-a", "trace-a", null,
                () -> { startOrder.add("a2"); await(releaseA2); return success("a2"); }));
        awaitTrue(() -> startOrder.contains("a2"), 2_000L);

        // 用户 A 堆积 20 个工具（2 个执行中 + 18 个排队），用户 B 只提交 1 个。
        List<CompletableFuture<ToolExecutionResult>> queuedA = new ArrayList<>();
        for (int index = 3; index <= 20; index++) {
            int call = index;
            queuedA.add(executor.submit(new TestTask("user-a", "run-a", "trace-a", null,
                    () -> { startOrder.add("a" + call); return success("a" + call); })));
        }
        CompletableFuture<ToolExecutionResult> b1 = executor.submit(new TestTask("user-b", "run-b", "trace-b", null,
                () -> { startOrder.add("b1"); await(releaseB1); return success("b1"); }));

        releaseA1.countDown();
        awaitTrue(() -> startOrder.contains("b1"), 3_000L);
        assertFalse("另一个槽位仍被 A2 占用时，A3 不应越过用户 B", startOrder.contains("a3"));

        releaseA2.countDown();
        awaitTrue(() -> startOrder.contains("a3"), 3_000L);
        assertTrue("B 应先于 A3 启动，实际顺序=" + startOrder,
                startOrder.indexOf("b1") < startOrder.indexOf("a3"));
        releaseB1.countDown();
        for (CompletableFuture<ToolExecutionResult> future : queuedA) {
            future.get(3, TimeUnit.SECONDS);
        }
        a2.get(3, TimeUnit.SECONDS);
        b1.get(3, TimeUnit.SECONDS);
    }

    @Test
    public void shouldTimeoutQueuedToolWithStableCode() throws Exception {
        executor = executor(1, 4, 8, 1, 100L);
        CountDownLatch release = new CountDownLatch(1);
        CompletableFuture<ToolExecutionResult> running = executor.submit(new TestTask(
                "user-a", "run-a", "trace-a", null,
                () -> { await(release); return success("running"); }));
        awaitTrue(() -> active() == 1, 2_000L);

        CompletableFuture<ToolExecutionResult> queued = executor.submit(new TestTask(
                "user-a", "run-a", "trace-a", null, () -> success("queued")));

        ToolExecutionResult result = queued.get(2, TimeUnit.SECONDS);
        assertFalse(result.isSuccess());
        assertEquals(ReActToolBatchExecutor.QUEUE_TIMEOUT, result.getErrorCode());
        assertTrue(result.getLlmObservation().contains("排队超时"));
        assertEquals(0, queueDepth());

        release.countDown();
        running.get(2, TimeUnit.SECONDS);
        assertEquals(1L, totals(executor.metricsSnapshot(null, null, null, 10)).get("timeout"));
    }

    @Test
    public void shouldRejectWhenBoundedQueueIsFull() throws Exception {
        executor = executor(1, 4, 8, 1, 30_000L);
        CountDownLatch release = new CountDownLatch(1);
        CompletableFuture<ToolExecutionResult> running = executor.submit(new TestTask(
                "user-a", "run-a", "trace-a", null,
                () -> { await(release); return success("running"); }));
        awaitTrue(() -> active() == 1, 2_000L);
        executor.submit(new TestTask("user-a", "run-a", "trace-a", null, () -> success("queued")));

        ToolExecutionResult rejected = executor.submit(new TestTask(
                "user-a", "run-a", "trace-a", null, () -> success("rejected"))).get(1, TimeUnit.SECONDS);
        assertFalse(rejected.isSuccess());
        assertEquals(ReActToolBatchExecutor.QUEUE_FULL, rejected.getErrorCode());
        assertEquals(1L, totals(executor.metricsSnapshot(null, null, null, 10)).get("rejected"));

        release.countDown();
        running.get(2, TimeUnit.SECONDS);
    }

    @Test
    public void shouldRemoveQueuedToolImmediatelyWhenRunCancelled() throws Exception {
        executor = executor(1, 4, 8, 8, 30_000L);
        CountDownLatch release = new CountDownLatch(1);
        TestToken token = new TestToken();
        CompletableFuture<ToolExecutionResult> running = executor.submit(new TestTask(
                "user-a", "run-a", "trace-a", null,
                () -> { await(release); return success("running"); }));
        awaitTrue(() -> active() == 1, 2_000L);

        CompletableFuture<ToolExecutionResult> queued = executor.submit(new TestTask(
                "user-a", "run-a", "trace-a", token, () -> success("queued")));
        token.cancel();

        ToolExecutionResult result = queued.get(1, TimeUnit.SECONDS);
        assertEquals("cancelled", result.getStatus());
        assertEquals(0, queueDepth());

        release.countDown();
        running.get(2, TimeUnit.SECONDS);
        // 取消按 Run 传播：排队的工具立即移除，执行中的同 Run 工具也被标记为取消。
        // metrics 由 worker 自然结束时更新，future 则已在 cancelRun 中提前完成。
        awaitTrue(() -> totals(executor.metricsSnapshot(null, null, null, 10)).get("cancelled").equals(2L), 2_000L);
    }

    @Test
    public void shouldInterruptRunningToolAndDropActiveToZeroWithinFiveSeconds() throws Exception {
        executor = executor(1, 4, 8, 8, 30_000L);
        TestToken token = new TestToken();
        CompletableFuture<ToolExecutionResult> running = executor.submit(new TestTask(
                "user-a", "run-a", "trace-a", token,
                () -> {
                    Thread.sleep(5_000L);
                    return success("running");
                }));
        awaitTrue(() -> active() == 1, 2_000L);

        long started = System.nanoTime();
        token.cancel();
        ToolExecutionResult result = running.get(5, TimeUnit.SECONDS);
        long elapsedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started);

        assertEquals("cancelled", result.getStatus());
        assertEquals("RUN_CANCELLED", result.getErrorCode());
        assertTrue("取消应在 5s 内完成，实际 " + elapsedMs + "ms", elapsedMs < 5_000L);
        awaitTrue(() -> active() == 0, 2_000L);
    }

    @Test
    public void shouldPropagateQueueFullRejectionToRunnableCaller() throws Exception {
        executor = executor(1, 4, 8, 1, 30_000L);
        CountDownLatch release = new CountDownLatch(1);
        CompletableFuture<ToolExecutionResult> running = executor.submit(new TestTask(
                "user-a", "run-a", "trace-a", null, () -> { await(release); return success("running"); }));
        awaitTrue(() -> active() == 1, 2_000L);
        executor.submit(new TestTask("user-a", "run-a", "trace-a", null, () -> success("queued")));

        try {
            executor.execute(() -> { });
            assertTrue("队列满时 execute(Runnable) 必须同步抛出拒绝", false);
        } catch (RejectedExecutionException expected) {
            assertTrue(expected.getMessage() != null && !expected.getMessage().isBlank());
        } finally {
            release.countDown();
            running.get(2, TimeUnit.SECONDS);
        }
    }

    @Test
    public void shouldExposeMetricsByUserRunAndTraceWithoutToolContent() throws Exception {
        executor = executor(1, 4, 8, 8, 30_000L);
        CompletableFuture<ToolExecutionResult> future = executor.submit(new TestTask(
                "user-metrics", "run-metrics", "trace-metrics", null, () -> success("done")));
        future.get(2, TimeUnit.SECONDS);

        Map<String, Object> snapshot = executor.metricsSnapshot("user-metrics", "run-metrics", "trace-metrics", 10);
        assertEquals(0, snapshot.get("active"));
        assertEquals(0, snapshot.get("queueDepth"));
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> runs = (List<Map<String, Object>>) snapshot.get("runs");
        assertEquals(1, runs.size());
        Map<String, Object> run = runs.get(0);
        assertEquals("user-metrics", run.get("userId"));
        assertEquals("run-metrics", run.get("runId"));
        assertEquals("trace-metrics", run.get("traceId"));
        assertEquals(1L, run.get("submitted"));
        assertEquals(1L, run.get("completed"));
        assertFalse(run.containsKey("arguments"));
        assertFalse(run.containsKey("observation"));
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

    private int active() {
        return ((Number) executor.metricsSnapshot(null, null, null, 1).get("active")).intValue();
    }

    private int queueDepth() {
        return ((Number) executor.metricsSnapshot(null, null, null, 1).get("queueDepth")).intValue();
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> totals(Map<String, Object> snapshot) {
        return (Map<String, Object>) snapshot.get("totals");
    }

    private static void await(CountDownLatch latch) throws InterruptedException {
        latch.await(5, TimeUnit.SECONDS);
    }

    private static void awaitTrue(BooleanSupplier supplier, long timeoutMs) throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeoutMs);
        while (System.nanoTime() < deadline) {
            if (supplier.getAsBoolean()) {
                return;
            }
            Thread.sleep(10L);
        }
        assertTrue("condition not met in " + timeoutMs + "ms", supplier.getAsBoolean());
    }

    private static ToolExecutionResult success(String callId) {
        return ToolExecutionResult.builder()
                .toolName("test_tool")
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
                .toolName("test_tool")
                .success(false)
                .status("cancelled")
                .errorCode("RUN_CANCELLED")
                .llmObservation("已取消，未执行。")
                .arguments(Map.of())
                .metadata(Map.of())
                .build();
    }

    private static ToolExecutionResult rejected(String code, String message) {
        return ToolExecutionResult.builder()
                .toolName("test_tool")
                .success(false)
                .status("failed")
                .errorCode(code)
                .errorMessage(message)
                .llmObservation(message)
                .arguments(Map.of())
                .metadata(Map.of())
                .build();
    }

    private interface BooleanSupplier {
        boolean getAsBoolean();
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
        @Override public ToolExecutionResult cancelled() { return ReActToolBatchExecutorCapacityTest.cancelled(); }
        @Override public ToolExecutionResult rejected(String code, String message) {
            return ReActToolBatchExecutorCapacityTest.rejected(code, message);
        }
    }

    private static final class TestToken implements RunCancellationToken {
        private final AtomicBoolean cancelled = new AtomicBoolean();
        private final List<Runnable> listeners = Collections.synchronizedList(new ArrayList<>());

        @Override
        public boolean isCancelled() {
            return cancelled.get();
        }

        @Override
        public void onCancel(Runnable listener) {
            if (listener == null) {
                return;
            }
            if (cancelled.get()) {
                listener.run();
                return;
            }
            listeners.add(listener);
            if (cancelled.get()) {
                listeners.remove(listener);
                listener.run();
            }
        }

        private void cancel() {
            if (!cancelled.compareAndSet(false, true)) {
                return;
            }
            List<Runnable> copy;
            synchronized (listeners) {
                copy = new ArrayList<>(listeners);
                listeners.clear();
            }
            for (Runnable listener : copy) {
                listener.run();
            }
        }
    }
}
