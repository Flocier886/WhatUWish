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
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

/**
 * T-20261204-57 P1-1：工具忽略中断时，取消仍必须让 wave 在 5s 内收敛。
 *
 * <p>执行器在取消时立即以 {@code cancelled()} 完成 running future；worker 可继续
 * 自然结束，但迟到结果不会回传。本用例断言修复后的行为，不再断言缺陷。</p>
 */
public class T55P1NonInterruptibleToolTest {

    private ReActToolBatchExecutor executor;

    @After
    public void tearDown() {
        if (executor != null) {
            executor.shutdown();
        }
    }

    @Test
    public void cancellationConvergesWaveWithinFiveSecondsEvenWhenToolIgnoresInterrupt() throws Exception {
        executor = executor();
        TestToken token = new TestToken();
        AtomicBoolean release = new AtomicBoolean(false);
        CountDownLatch started = new CountDownLatch(1);

        CompletableFuture<ToolExecutionResult> running = executor.submit(new TestTask(
                "user-p1", "run-p1", "trace-p1", token,
                () -> {
                    started.countDown();
                    // 模拟 native/第三方 SDK/CLI 子进程：吞掉中断，继续执行。
                    while (!release.get()) {
                        try {
                            Thread.sleep(25L);
                        } catch (InterruptedException ignored) {
                            Thread.interrupted(); // 清除中断标志，继续
                        }
                    }
                    return success("late");
                }));

        assertTrue("不可中断工具必须已开始", started.await(2, TimeUnit.SECONDS));
        awaitActive(1, 2_000L);

        long startedAt = System.nanoTime();
        token.cancel(); // 触发 cancelRun：立即以 cancelled 完成 running future

        // ReActAgent 的等价等待：CompletableFuture.allOf(wave).get(5s)
        CompletableFuture<Void> wave = CompletableFuture.allOf(running);
        wave.get(5, TimeUnit.SECONDS);
        long elapsedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startedAt);

        assertTrue("取消后 wave 应在 5s 内收敛，实际 " + elapsedMs + "ms", elapsedMs < 5_000L);
        assertTrue("running future 必须已完成", running.isDone());
        ToolExecutionResult result = running.get(1, TimeUnit.SECONDS);
        assertEquals("cancelled", result.getStatus());
        assertEquals("RUN_CANCELLED", result.getErrorCode());
        assertTrue("取消结果不得登记 ledger", result.getLedgerFacts().isEmpty());
        assertTrue("取消结果不得登记 artifact", result.getArtifactRefs().isEmpty());

        // 释放工具线程：worker 自然结束，迟到结果不得覆盖已完成的 cancelled future。
        release.set(true);
        awaitTrue(() -> active() == 0 && queueDepth() == 0, 5_000L);
        assertEquals(1L, totals().get("cancelled"));
        ToolExecutionResult afterRelease = running.get(1, TimeUnit.SECONDS);
        assertEquals("cancelled", afterRelease.getStatus());
        assertEquals("RUN_CANCELLED", afterRelease.getErrorCode());
    }

    private ReActToolBatchExecutor executor() {
        ReActToolBatchExecutor created = new ReActToolBatchExecutor();
        ReflectionTestUtils.setField(created, "maxConcurrency", 1);
        ReflectionTestUtils.setField(created, "maxPerRun", 4);
        ReflectionTestUtils.setField(created, "maxPerUser", 8);
        ReflectionTestUtils.setField(created, "queueCapacity", 8);
        ReflectionTestUtils.setField(created, "queueTimeoutMs", 30_000L);
        return created;
    }

    private int active() {
        return ((Number) executor.metricsSnapshot(null, null, null, 1).get("active")).intValue();
    }

    private int queueDepth() {
        return ((Number) executor.metricsSnapshot(null, null, null, 1).get("queueDepth")).intValue();
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> totals() {
        return (Map<String, Object>) executor.metricsSnapshot(null, null, null, 1).get("totals");
    }

    private void awaitActive(int expected, long timeoutMs) throws InterruptedException {
        awaitTrue(() -> active() == expected, timeoutMs);
    }

    private void awaitTrue(java.util.function.BooleanSupplier condition, long timeoutMs) throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeoutMs);
        while (System.nanoTime() < deadline) {
            if (condition.getAsBoolean()) {
                return;
            }
            Thread.sleep(10L);
        }
        assertTrue("condition not met in " + timeoutMs + "ms", condition.getAsBoolean());
    }

    private static ToolExecutionResult success(String callId) {
        return ToolExecutionResult.builder()
                .toolName("non_interruptible_tool")
                .toolCallId(callId)
                .success(true)
                .status("success")
                .llmObservation("late")
                .arguments(Map.of())
                .metadata(Map.of())
                .build();
    }

    private static ToolExecutionResult cancelled() {
        return ToolExecutionResult.builder()
                .toolName("non_interruptible_tool")
                .success(false)
                .status("cancelled")
                .errorCode("RUN_CANCELLED")
                .llmObservation("已取消，未执行。")
                .arguments(Map.of())
                .metadata(Map.of())
                .ledgerFacts(List.of())
                .artifactRefs(List.of())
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
        @Override public ToolExecutionResult cancelled() { return T55P1NonInterruptibleToolTest.cancelled(); }
        @Override public ToolExecutionResult rejected(String code, String message) {
            return cancelled();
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

        @Override
        public void removeCancelListener(Runnable listener) {
            listeners.remove(listener);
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
