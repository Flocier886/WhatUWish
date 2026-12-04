package com.flocier.domain.agent.runtime.agent.react;

import com.flocier.domain.agent.runtime.agent.RunCancellationToken;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import jakarta.annotation.PreDestroy;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CancellationException;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Executor;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;

/**
 * ReAct 同轮工具调用的专用调度器。
 *
 * <p>该调度器只承载工具业务，不承载心跳或其他运行时任务。它同时约束全局并发、
 * 每 Run/每用户并发，使用有界队列和排队超时，并按“当前活跃数最少优先”做公平调度，
 * 避免单个用户或单个 Run 占满全部槽位。</p>
 */
@Slf4j
@Component
public class ReActToolBatchExecutor implements Executor {

    public static final String QUEUE_FULL = "TOOL_QUEUE_FULL";
    public static final String QUEUE_TIMEOUT = "TOOL_QUEUE_TIMEOUT";
    public static final String TOOL_EXECUTE_ERROR = "tool_execute_error";
    public static final String QUEUE_FULL_MESSAGE = "当前任务较多，该工具调用未执行，请稍后重试。";
    public static final String QUEUE_TIMEOUT_MESSAGE = "该工具调用排队超时，未执行，请稍后重试。";
    public static final String TOOL_EXECUTE_ERROR_MESSAGE = "工具执行异常。";

    @Value("${agent.react.tool.max-concurrency:64}")
    private int maxConcurrency = 64;
    @Value("${agent.react.tool.max-per-run:32}")
    private int maxPerRun = 32;
    @Value("${agent.react.tool.max-per-user:32}")
    private int maxPerUser = 32;
    @Value("${agent.react.tool.queue-capacity:512}")
    private int queueCapacity = 512;
    @Value("${agent.react.tool.queue-timeout-ms:120000}")
    private long queueTimeoutMs = 120_000L;
    @Value("${agent.react.tool.metrics-max-runs:2048}")
    private int metricsMaxRuns = 2048;

    private final Object lock = new Object();
    private final AtomicLong sequence = new AtomicLong();
    private final Deque<Task> queue = new ArrayDeque<>();
    private final Map<String, Deque<Task>> userQueues = new HashMap<>();
    private final Map<String, Integer> activeByUser = new HashMap<>();
    private final Map<String, Integer> activeByRun = new HashMap<>();
    private final Map<Long, Task> running = new HashMap<>();
    private final AtomicBoolean started = new AtomicBoolean();
    private final AtomicBoolean shutdown = new AtomicBoolean();

    private ReActToolMetrics metrics = new ReActToolMetrics();
    private ExecutorService workers;
    private ScheduledExecutorService timeoutScheduler;
    private Thread dispatcher;

    /**
     * 兼容 {@link Executor} 入口。ReAct 主链路使用 {@link #submit(ToolTask)} 以获得配额、
     * 排队超时、取消和指标；直接 execute 仍保留给既有调用方。
     */
    @Override
    public void execute(Runnable command) {
        if (command == null) {
            throw new NullPointerException("command");
        }
        AtomicReference<RejectedExecutionException> rejection = new AtomicReference<>();
        CompletableFuture<ToolExecutionResult> future = submit(new ToolTask() {
            @Override
            public String userId() { return null; }
            @Override
            public String runId() { return null; }
            @Override
            public String traceId() { return null; }
            @Override
            public RunCancellationToken cancellationToken() { return null; }
            @Override
            public ToolExecutionResult execute() {
                command.run();
                return null;
            }
            @Override
            public ToolExecutionResult cancelled() { return null; }
            @Override
            public ToolExecutionResult rejected(String errorCode, String message) {
                rejection.set(new RejectedExecutionException(message));
                return null;
            }
        });
        // 不在 whenComplete 内抛异常：CompletableFuture 会吞掉该异常，调用方与指标都看不到。
        future.whenComplete((result, failure) -> {
            if (failure instanceof CancellationException) {
                return;
            }
            if (failure != null) {
                log.error("react tool runnable failed, errorType={}", failure.getClass().getSimpleName());
            } else if (rejection.get() != null) {
                log.warn("react tool runnable rejected, errorCode={}, errorType={}",
                        result == null ? null : result.getErrorCode(), "RejectedExecutionException");
            }
        });
        // 队列满在 submit 内同步返回；让兼容入口的调用方仍能观察到拒绝。
        RejectedExecutionException rejected = rejection.get();
        if (rejected != null) {
            throw rejected;
        }
    }

    /**
     * 提交一个工具执行任务。队列满或排队超时不会静默丢弃：返回的 future 会完成一个
     * 稳定的失败结果，由 ReAct 按原有工具失败路径合并与落账。
     */
    public CompletableFuture<ToolExecutionResult> submit(ToolTask toolTask) {
        if (toolTask == null) {
            throw new NullPointerException("toolTask");
        }
        ensureStarted();

        Task task = new Task(toolTask, sequence.incrementAndGet());
        Task rejected = null;
        synchronized (lock) {
            if (shutdown.get()) {
                rejected = task;
            } else if (queue.size() >= queueCapacity) {
                rejected = task;
            } else {
                task.queued = true;
                queue.addLast(task);
                userQueues.computeIfAbsent(task.userKey, key -> new ArrayDeque<>()).addLast(task);
                metrics.enqueued(task.identity());
                lock.notifyAll();
            }
        }
        if (rejected != null) {
            metrics.rejected(task.identity(), 0L);
            log.warn("react tool queue rejected, userId={}, runId={}, traceId={}, toolCallId={}, toolName={}, queueDepth={}",
                    task.userId, task.runId, task.traceId, task.toolCallId, task.toolName, queueDepth());
            task.future.complete(toolTask.rejected(QUEUE_FULL, QUEUE_FULL_MESSAGE));
            return task.future;
        }

        RunCancellationToken token = toolTask.cancellationToken();
        if (token != null) {
            Runnable cancelListener = () -> cancelRun(task.runKey);
            token.onCancel(cancelListener);
            // 任务结束后立即注销，避免长 Run 每个工具调用都累积一个取消闭包。
            task.future.whenComplete((result, failure) -> token.removeCancelListener(cancelListener));
        }
        return task.future;
    }

    /** 当前自动化指标快照；只含计数/耗时，不含工具参数或 observation。 */
    public Map<String, Object> metricsSnapshot(String userId, String runId, String traceId, int limit) {
        return metrics.snapshot(userId, runId, traceId, limit);
    }

    /** 当前每 Run 配额；ReAct 按此值把超大批次拆成串行波次，避免同 Run 任务互相等到超时。 */
    public int maxPerRun() {
        return Math.max(1, maxPerRun);
    }

    int activeCount() {
        return metrics.active();
    }

    int queueDepth() {
        synchronized (lock) {
            return queue.size();
        }
    }

    @PreDestroy
    public void shutdown() {
        if (!shutdown.compareAndSet(false, true)) {
            return;
        }
        List<Task> queued;
        synchronized (lock) {
            queued = new ArrayList<>(queue);
            queue.clear();
            userQueues.clear();
            activeByUser.clear();
            activeByRun.clear();
            lock.notifyAll();
        }
        for (Task task : queued) {
            metrics.cancelledQueued(task.identity(), task.queueWaitMs());
            task.future.complete(task.task.cancelled());
        }
        if (dispatcher != null) {
            dispatcher.interrupt();
        }
        if (timeoutScheduler != null) {
            timeoutScheduler.shutdownNow();
        }
        if (workers != null) {
            workers.shutdownNow();
        }
    }

    private void ensureStarted() {
        if (started.get()) {
            return;
        }
        synchronized (lock) {
            if (!started.compareAndSet(false, true)) {
                return;
            }
            maxConcurrency = Math.max(1, maxConcurrency);
            maxPerRun = Math.max(1, maxPerRun);
            maxPerUser = Math.max(1, maxPerUser);
            queueCapacity = Math.max(1, queueCapacity);
            queueTimeoutMs = Math.max(1L, queueTimeoutMs);
            metricsMaxRuns = Math.max(16, metricsMaxRuns);
            metrics = new ReActToolMetrics(metricsMaxRuns);
            workers = Executors.newFixedThreadPool(maxConcurrency, new NamedThreadFactory());
            dispatcher = new Thread(this::dispatchLoop, "react-tool-dispatcher");
            dispatcher.setDaemon(true);
            dispatcher.start();
            timeoutScheduler = Executors.newSingleThreadScheduledExecutor(runnable -> {
                Thread thread = new Thread(runnable, "react-tool-queue-timeout");
                thread.setDaemon(true);
                return thread;
            });
            long period = Math.max(50L, Math.min(500L, queueTimeoutMs / 4));
            timeoutScheduler.scheduleAtFixedRate(this::expireQueuedTasks, period, period, TimeUnit.MILLISECONDS);
            log.info("react tool executor started, maxConcurrency={}, maxPerRun={}, maxPerUser={}, queueCapacity={}, queueTimeoutMs={}",
                    maxConcurrency, maxPerRun, maxPerUser, queueCapacity, queueTimeoutMs);
        }
    }

    private void dispatchLoop() {
        while (!shutdown.get()) {
            Task dispatched = null;
            synchronized (lock) {
                while (!shutdown.get()) {
                    dispatched = selectNext();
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
                removeFromQueue(dispatched);
                dispatched.startedAtNanos = System.nanoTime();
                running.put(dispatched.sequence, dispatched);
                increment(activeByUser, dispatched.userKey);
                increment(activeByRun, dispatched.runKey);
                metrics.started(dispatched.identity());
            }
            final Task current = dispatched;
            try {
                workers.execute(() -> runTask(current));
            } catch (RejectedExecutionException rejected) {
                synchronized (lock) {
                    running.remove(current.sequence);
                    decrement(activeByUser, current.userKey);
                    decrement(activeByRun, current.runKey);
                    lock.notifyAll();
                }
                metrics.finished(current.identity(), 0L, false, false);
                current.future.complete(current.task.rejected(QUEUE_FULL, QUEUE_FULL_MESSAGE));
            }
        }
    }

    /**
     * 选择下一个可执行任务：先过滤达到每用户/每 Run 配额的队列，再在剩余用户中选择
     * 当前活跃任务数最少者。这样用户 A 堆积 20 个工具时，用户 B 的 1 个工具会在
     * 下一个空槽位优先启动，而不是排在 A 的剩余任务之后。
     */
    private Task selectNext() {
        if (running.size() >= maxConcurrency) {
            return null;
        }
        Task best = null;
        int bestUserActive = Integer.MAX_VALUE;
        int bestRunActive = Integer.MAX_VALUE;
        for (Map.Entry<String, Deque<Task>> entry : userQueues.entrySet()) {
            Deque<Task> tasks = entry.getValue();
            if (tasks == null || tasks.isEmpty()) {
                continue;
            }
            int userActive = activeByUser.getOrDefault(entry.getKey(), 0);
            if (userActive >= maxPerUser) {
                continue;
            }
            Task candidate = null;
            int candidateRunActive = Integer.MAX_VALUE;
            for (Task task : tasks) {
                int runActive = activeByRun.getOrDefault(task.runKey, 0);
                if (runActive >= maxPerRun) {
                    continue;
                }
                // 同一用户有多个 Run 时，优先启动当前活跃数更少的 Run。
                if (candidate == null || runActive < candidateRunActive) {
                    candidate = task;
                    candidateRunActive = runActive;
                }
            }
            if (candidate == null) {
                continue;
            }
            if (best == null || userActive < bestUserActive
                    || (userActive == bestUserActive && candidateRunActive < bestRunActive)
                    || (userActive == bestUserActive && candidateRunActive == bestRunActive
                        && candidate.sequence < best.sequence)) {
                best = candidate;
                bestUserActive = userActive;
                bestRunActive = candidateRunActive;
            }
        }
        return best;
    }

    private void runTask(Task task) {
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
            result = rejectedQuietly(task, TOOL_EXECUTE_ERROR, TOOL_EXECUTE_ERROR_MESSAGE);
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
            decrement(activeByUser, task.userKey);
            decrement(activeByRun, task.runKey);
            task.workerThread = null;
            lock.notifyAll();
        }
        metrics.finished(task.identity(), TimeUnit.NANOSECONDS.toMillis(durationNanos),
                result != null && result.isSuccess(), wasCancelled);
        task.future.complete(result);
    }

    private void expireQueuedTasks() {
        if (shutdown.get()) {
            return;
        }
        long now = System.nanoTime();
        List<Task> expired = new ArrayList<>();
        synchronized (lock) {
            for (Task task : queue) {
                if (now - task.enqueuedAtNanos >= TimeUnit.MILLISECONDS.toNanos(queueTimeoutMs)) {
                    expired.add(task);
                }
            }
            for (Task task : expired) {
                removeFromQueue(task);
            }
            if (!expired.isEmpty()) {
                lock.notifyAll();
            }
        }
        for (Task task : expired) {
            long waitMs = task.queueWaitMs();
            metrics.timeout(task.identity(), waitMs);
            log.warn("react tool queue timeout, userId={}, runId={}, traceId={}, toolCallId={}, toolName={}, queueWaitMs={}",
                    task.userId, task.runId, task.traceId, task.toolCallId, task.toolName, waitMs);
            task.future.complete(task.task.rejected(QUEUE_TIMEOUT, QUEUE_TIMEOUT_MESSAGE));
        }
    }

    private void cancelRun(String runKey) {
        List<Task> queuedCancelled = new ArrayList<>();
        List<Task> runningCancelled = new ArrayList<>();
        synchronized (lock) {
            for (Task task : new ArrayList<>(queue)) {
                if (runKey.equals(task.runKey)) {
                    removeFromQueue(task);
                    queuedCancelled.add(task);
                }
            }
            for (Task task : running.values()) {
                if (runKey.equals(task.runKey)) {
                    task.cancelled.set(true);
                    Thread worker = task.workerThread;
                    if (worker != null) {
                        worker.interrupt();
                    }
                    runningCancelled.add(task);
                }
            }
            if (!queuedCancelled.isEmpty()) {
                lock.notifyAll();
            }
        }
        for (Task task : queuedCancelled) {
            metrics.cancelledQueued(task.identity(), task.queueWaitMs());
            task.future.complete(task.task.cancelled());
        }
        // 立即以 cancelled 完成 running future：即使工具忽略中断，ReAct 的 wave join
        // 也会在 5s 内收敛；worker 之后自然结束，但不会再完成该 future。
        for (Task task : runningCancelled) {
            task.future.complete(task.task.cancelled());
        }
        if (!runningCancelled.isEmpty()) {
            log.info("react tool run cancelled, runId={}, queuedRemoved={}, runningIrreversible={}",
                    runKey, queuedCancelled.size(), runningCancelled.size());
        }
    }

    /** 拒绝结果构造失败也不能让 worker 线程带着未完成 future 退出。 */
    private static ToolExecutionResult rejectedQuietly(Task task, String errorCode, String message) {
        try {
            return task.task.rejected(errorCode, message);
        } catch (Throwable ignored) {
            return null;
        }
    }

    private void removeFromQueue(Task task) {
        if (!task.queued) {
            return;
        }
        task.queued = false;
        queue.remove(task);
        Deque<Task> tasks = userQueues.get(task.userKey);
        if (tasks != null) {
            tasks.remove(task);
            if (tasks.isEmpty()) {
                userQueues.remove(task.userKey);
            }
        }
        metrics.dequeued(task.identity(), task.queueWaitMs());
    }

    private static void increment(Map<String, Integer> counts, String key) {
        counts.merge(key, 1, Integer::sum);
    }

    private static void decrement(Map<String, Integer> counts, String key) {
        Integer value = counts.get(key);
        if (value == null || value <= 1) {
            counts.remove(key);
        } else {
            counts.put(key, value - 1);
        }
    }

    private static final class Task {
        private final ToolTask task;
        private final long sequence;
        private final String userId;
        private final String runId;
        private final String traceId;
        private final String userKey;
        private final String runKey;
        private final String toolCallId;
        private final String toolName;
        private final CompletableFuture<ToolExecutionResult> future = new CompletableFuture<>();
        private final AtomicBoolean cancelled = new AtomicBoolean();
        private final long enqueuedAtNanos = System.nanoTime();
        private volatile boolean queued;
        private volatile long startedAtNanos;
        private volatile Thread workerThread;

        private Task(ToolTask task, long sequence) {
            this.task = task;
            this.sequence = sequence;
            this.userId = StringUtils.hasText(task.userId()) ? task.userId().trim() : null;
            this.runId = StringUtils.hasText(task.runId()) ? task.runId().trim() : null;
            this.traceId = StringUtils.hasText(task.traceId()) ? task.traceId().trim() : null;
            this.runKey = runId != null ? runId : "request:" + sequence;
            this.userKey = userId != null ? userId : "run:" + runKey;
            this.toolCallId = task.toolCallId();
            this.toolName = task.toolName();
        }

        private Identity identity() {
            return new Identity(userId, runId, traceId == null ? runKey : traceId);
        }

        private long queueWaitMs() {
            return TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - enqueuedAtNanos);
        }
    }

    /** 工具执行上下文：身份用于指标/公平性，取消结果与拒绝结果由调用方提供。 */
    public interface ToolTask {
        default String userId() { return null; }
        default String runId() { return null; }
        default String traceId() { return null; }
        default String toolCallId() { return null; }
        default String toolName() { return null; }
        default RunCancellationToken cancellationToken() { return null; }
        ToolExecutionResult execute() throws Exception;
        ToolExecutionResult cancelled();
        ToolExecutionResult rejected(String errorCode, String message);
    }

    /** 指标身份，不含工具参数/observation。 */
    public record Identity(String userId, String runId, String traceId) {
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
