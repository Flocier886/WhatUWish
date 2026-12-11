package com.flocier.domain.agent.runtime.agent.react;

import lombok.extern.slf4j.Slf4j;

import java.util.List;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * 排队超时计时与触发。
 *
 * <p>只负责周期调度与超时任务的指标/日志/future 完成；队列扫描与移除委托
 * {@link ToolTaskQueue#expire(long, long)}。</p>
 */
@Slf4j
final class ToolTaskTimeoutScheduler {

    private final Object lock;
    private final ToolTaskQueue queue;
    private final ReActToolMetrics metrics;
    private final long queueTimeoutMs;
    private final AtomicBoolean shutdown;

    private ScheduledExecutorService scheduler;

    ToolTaskTimeoutScheduler(Object lock, ToolTaskQueue queue, ReActToolMetrics metrics,
                             long queueTimeoutMs, AtomicBoolean shutdown) {
        this.lock = lock;
        this.queue = queue;
        this.metrics = metrics;
        this.queueTimeoutMs = queueTimeoutMs;
        this.shutdown = shutdown;
    }

    void start() {
        scheduler = Executors.newSingleThreadScheduledExecutor(runnable -> {
            Thread thread = new Thread(runnable, "react-tool-queue-timeout");
            thread.setDaemon(true);
            return thread;
        });
        long period = Math.max(50L, Math.min(500L, queueTimeoutMs / 4));
        scheduler.scheduleAtFixedRate(this::expireQueuedTasks, period, period, TimeUnit.MILLISECONDS);
    }

    void shutdownNow() {
        if (scheduler != null) {
            scheduler.shutdownNow();
        }
    }

    private void expireQueuedTasks() {
        if (shutdown.get()) {
            return;
        }
        long now = System.nanoTime();
        List<ToolTaskEntry> expired;
        synchronized (lock) {
            expired = queue.expire(TimeUnit.MILLISECONDS.toNanos(queueTimeoutMs), now);
        }
        for (ToolTaskEntry task : expired) {
            long waitMs = task.queueWaitMs();
            metrics.timeout(task.identity(), waitMs);
            log.warn("react tool queue timeout, userId={}, runId={}, traceId={}, toolCallId={}, toolName={}, queueWaitMs={}",
                    task.userId, task.runId, task.traceId, task.toolCallId, task.toolName, waitMs);
            task.future.complete(task.task.rejected(ReActToolBatchExecutor.QUEUE_TIMEOUT,
                    ReActToolBatchExecutor.QUEUE_TIMEOUT_MESSAGE));
        }
    }
}
