package com.flocier.domain.agent.runtime.agent.react;

import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import lombok.extern.slf4j.Slf4j;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * 工具任务调度循环与 worker 执行。
 *
 * <p>负责公平取队、启动 worker、执行/取消任务以及运行中任务表；队列、配额和指标
 * 分别委托协作对象。调度状态由 {@link ReActToolBatchExecutor} 的共享锁保护。</p>
 */
@Slf4j
final class ToolTaskDispatcher {

    private final Object lock;
    private final ToolTaskQueue queue;
    private final RunQuotaTracker quotas;
    private final ReActToolMetrics metrics;
    private final int maxConcurrency;
    private final int maxPerUser;
    private final int maxPerRun;
    private final AtomicBoolean shutdown;
    private final Map<Long, ToolTaskEntry> running = new HashMap<>();

    private ExecutorService workers;
    private Thread dispatcher;

    ToolTaskDispatcher(Object lock, ToolTaskQueue queue, RunQuotaTracker quotas, ReActToolMetrics metrics,
                       int maxConcurrency, int maxPerUser, int maxPerRun, AtomicBoolean shutdown) {
        this.lock = lock;
        this.queue = queue;
        this.quotas = quotas;
        this.metrics = metrics;
        this.maxConcurrency = maxConcurrency;
        this.maxPerUser = maxPerUser;
        this.maxPerRun = maxPerRun;
        this.shutdown = shutdown;
    }

    void start() {
        workers = Executors.newFixedThreadPool(maxConcurrency, new NamedThreadFactory());
        dispatcher = new Thread(this::dispatchLoop, "react-tool-dispatcher");
        dispatcher.setDaemon(true);
        dispatcher.start();
    }

    void interruptDispatcher() {
        if (dispatcher != null) {
            dispatcher.interrupt();
        }
    }

    void shutdownWorkers() {
        if (workers != null) {
            workers.shutdownNow();
        }
    }

    /** 标记同 Run 运行中任务为取消并中断 worker；调用方需持有共享锁。 */
    List<ToolTaskEntry> cancelRunning(String runKey) {
        List<ToolTaskEntry> cancelled = new ArrayList<>();
        for (ToolTaskEntry task : running.values()) {
            if (runKey.equals(task.runKey)) {
                task.cancelled.set(true);
                Thread worker = task.workerThread;
                if (worker != null) {
                    worker.interrupt();
                }
                cancelled.add(task);
            }
        }
        return cancelled;
    }

    private void dispatchLoop() {
        while (!shutdown.get()) {
            ToolTaskEntry dispatched = null;
            synchronized (lock) {
                while (!shutdown.get()) {
                    dispatched = queue.selectNext(maxConcurrency, running.size(), maxPerUser, maxPerRun, quotas);
                    if (dispatched != null) {
                        break;
                    }
                    try {
                        lock.wait(250L);
                    } catch (InterruptedException interrupted) {
                        Thread.currentThread().interrupt();
                        return;
                    }
                }
                if (shutdown.get() || dispatched == null) {
                    continue;
                }
                queue.remove(dispatched);
                dispatched.startedAtNanos = System.nanoTime();
                running.put(dispatched.sequence, dispatched);
                quotas.acquire(dispatched.userKey, dispatched.runKey);
                metrics.started(dispatched.identity());
            }
            final ToolTaskEntry current = dispatched;
            try {
                workers.execute(() -> runTask(current));
            } catch (RejectedExecutionException rejected) {
                synchronized (lock) {
                    running.remove(current.sequence);
                    quotas.release(current.userKey, current.runKey);
                    lock.notifyAll();
                }
                metrics.finished(current.identity(), 0L, false, false);
                current.future.complete(current.task.rejected(ReActToolBatchExecutor.QUEUE_FULL,
                        ReActToolBatchExecutor.QUEUE_FULL_MESSAGE));
            }
        }
    }

    private void runTask(ToolTaskEntry task) {
        long durationNanos = 0L;
        ToolExecutionResult result;
        boolean cancelled = false;
        task.workerThread = Thread.currentThread();
        try {
            if (task.cancelled.get() || task.task.cancellationToken() != null
                    && task.task.cancellationToken().isCancelled()) {
                cancelled = true;
                result = task.task.cancelled();
            } else {
                result = task.task.execute();
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            cancelled = true;
            result = task.task.cancelled();
        } catch (Throwable failure) {
            // D-021：只记录异常类型；Throwable message/堆栈可能包含参数或用户内容。
            log.error("react tool task failed, userId={}, runId={}, traceId={}, toolCallId={}, toolName={}, errorType={}",
                    task.userId, task.runId, task.traceId, task.toolCallId, task.toolName,
                    failure.getClass().getSimpleName());
            result = rejectedQuietly(task, ReActToolBatchExecutor.TOOL_EXECUTE_ERROR,
                    ReActToolBatchExecutor.TOOL_EXECUTE_ERROR_MESSAGE);
        } finally {
            long finishedAt = System.nanoTime();
            durationNanos = task.startedAtNanos == 0L ? 0L : finishedAt - task.startedAtNanos;
        }

        boolean wasCancelled = cancelled || task.cancelled.get()
                || task.task.cancellationToken() != null && task.task.cancellationToken().isCancelled();
        if (wasCancelled) {
            // 工具可能在取消后才自然返回；不得把迟到的成功结果交给调用方。
            result = task.task.cancelled();
        }
        synchronized (lock) {
            running.remove(task.sequence);
            quotas.release(task.userKey, task.runKey);
            task.workerThread = null;
            lock.notifyAll();
        }
        metrics.finished(task.identity(), TimeUnit.NANOSECONDS.toMillis(durationNanos),
                result != null && result.isSuccess(), wasCancelled);
        task.future.complete(result);
    }

    /** 拒绝结果构造失败也不能让 worker 线程带着未完成 future 退出。 */
    private static ToolExecutionResult rejectedQuietly(ToolTaskEntry task, String errorCode, String message) {
        try {
            return task.task.rejected(errorCode, message);
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static final class NamedThreadFactory implements ThreadFactory {
        private final AtomicInteger sequence = new AtomicInteger();

        @Override
        public Thread newThread(Runnable runnable) {
            Thread thread = new Thread(runnable, "react-tool-batch-" + sequence.incrementAndGet());
            thread.setDaemon(true);
            return thread;
        }
    }
}
