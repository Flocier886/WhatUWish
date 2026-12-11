package com.flocier.domain.agent.runtime.agent.react;

import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import org.springframework.util.StringUtils;

import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * 队列中的单个工具任务及其执行状态。
 *
 * <p>仅包内可见；身份字段用于指标与公平调度，future 用于向调用方返回结果。</p>
 */
final class ToolTaskEntry {

    final ReActToolBatchExecutor.ToolTask task;
    final long sequence;
    final String userId;
    final String runId;
    final String traceId;
    final String userKey;
    final String runKey;
    final String toolCallId;
    final String toolName;
    final CompletableFuture<ToolExecutionResult> future = new CompletableFuture<>();
    final AtomicBoolean cancelled = new AtomicBoolean();
    final long enqueuedAtNanos = System.nanoTime();

    volatile boolean queued;
    volatile long startedAtNanos;
    volatile Thread workerThread;

    ToolTaskEntry(ReActToolBatchExecutor.ToolTask task, long sequence) {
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

    ReActToolBatchExecutor.Identity identity() {
        return new ReActToolBatchExecutor.Identity(userId, runId, traceId == null ? runKey : traceId);
    }

    long queueWaitMs() {
        return TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - enqueuedAtNanos);
    }
}
