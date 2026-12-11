package com.flocier.domain.agent.runtime.agent.react;

import com.flocier.domain.agent.runtime.agent.RunCancellationToken;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import jakarta.annotation.PreDestroy;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.Map;
import java.util.concurrent.CancellationException;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Executor;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;

/**
 * ReAct 同轮工具调用的专用调度器。
 *
 * <p>该调度器只承载工具业务，不承载心跳或其他运行时任务。它同时约束全局并发、
 * 每 Run/每用户并发，使用有界队列和排队超时，并按“当前活跃数最少优先”做公平调度，
 * 避免单个用户或单个 Run 占满全部槽位。</p>
 *
 * <p>队列/公平调度、配额计数、排队超时与 worker 执行分别由包内协作对象承担，
 * 本类只负责装配、提交、取消与关闭编排。</p>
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
    private final AtomicBoolean started = new AtomicBoolean();
    private final AtomicBoolean shutdown = new AtomicBoolean();

    private ReActToolMetrics metrics = new ReActToolMetrics();
    private ToolTaskQueue queue;
    private RunQuotaTracker quotas;
    private ToolTaskDispatcher dispatcher;
    private ToolTaskTimeoutScheduler timeoutScheduler;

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

        ToolTaskEntry task = new ToolTaskEntry(toolTask, sequence.incrementAndGet());
        boolean rejected;
        synchronized (lock) {
            rejected = shutdown.get() || !queue.enqueue(task);
        }
        if (rejected) {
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
            return queue == null ? 0 : queue.size();
        }
    }

    @PreDestroy
    public void shutdown() {
        if (!shutdown.compareAndSet(false, true)) {
            return;
        }
        List<ToolTaskEntry> queued;
        synchronized (lock) {
            queued = queue == null ? List.of() : queue.drainAll();
            if (quotas != null) quotas.clear();
            lock.notifyAll();
        }
        for (ToolTaskEntry task : queued) {
            metrics.cancelledQueued(task.identity(), task.queueWaitMs());
            task.future.complete(task.task.cancelled());
        }
        if (dispatcher != null) dispatcher.interruptDispatcher();
        if (timeoutScheduler != null) timeoutScheduler.shutdownNow();
        if (dispatcher != null) dispatcher.shutdownWorkers();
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
            queue = new ToolTaskQueue(lock, queueCapacity, metrics);
            quotas = new RunQuotaTracker();
            dispatcher = new ToolTaskDispatcher(lock, queue, quotas, metrics,
                    maxConcurrency, maxPerUser, maxPerRun, shutdown);
            dispatcher.start();
            timeoutScheduler = new ToolTaskTimeoutScheduler(lock, queue, metrics, queueTimeoutMs, shutdown);
            timeoutScheduler.start();
            log.info("react tool executor started, maxConcurrency={}, maxPerRun={}, maxPerUser={}, queueCapacity={}, queueTimeoutMs={}",
                    maxConcurrency, maxPerRun, maxPerUser, queueCapacity, queueTimeoutMs);
        }
    }

    private void cancelRun(String runKey) {
        List<ToolTaskEntry> queuedCancelled;
        List<ToolTaskEntry> runningCancelled;
        synchronized (lock) {
            queuedCancelled = queue.removeByRun(runKey);
            runningCancelled = dispatcher.cancelRunning(runKey);
            if (!queuedCancelled.isEmpty()) {
                lock.notifyAll();
            }
        }
        for (ToolTaskEntry task : queuedCancelled) {
            metrics.cancelledQueued(task.identity(), task.queueWaitMs());
            task.future.complete(task.task.cancelled());
        }
        // 立即以 cancelled 完成 running future：即使工具忽略中断，ReAct 的 wave join
        // 也会在 5s 内收敛；worker 之后自然结束，但不会再完成该 future。
        for (ToolTaskEntry task : runningCancelled) {
            task.future.complete(task.task.cancelled());
        }
        if (!runningCancelled.isEmpty()) {
            log.info("react tool run cancelled, runId={}, queuedRemoved={}, runningIrreversible={}",
                    runKey, queuedCancelled.size(), runningCancelled.size());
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
}
