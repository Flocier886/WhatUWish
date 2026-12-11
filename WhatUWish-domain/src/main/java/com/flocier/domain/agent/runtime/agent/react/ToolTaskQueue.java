package com.flocier.domain.agent.runtime.agent.react;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * 工具任务有界队列：容量、按用户分流、公平取队与移除。
 *
 * <p>所有方法都由 {@link ReActToolBatchExecutor} 的共享锁保护，调用方需持有该锁；
 * 本类不单独加锁，以保持入队、配额判定与调度选择的原子性。</p>
 */
final class ToolTaskQueue {

    private final Object lock;
    private final int capacity;
    private final ReActToolMetrics metrics;
    private final Deque<ToolTaskEntry> queue = new ArrayDeque<>();
    private final Map<String, Deque<ToolTaskEntry>> userQueues = new HashMap<>();

    ToolTaskQueue(Object lock, int capacity, ReActToolMetrics metrics) {
        this.lock = lock;
        this.capacity = capacity;
        this.metrics = metrics;
    }

    /** 入队；队列满时返回 false，不产生入队指标。 */
    boolean enqueue(ToolTaskEntry task) {
        if (queue.size() >= capacity) {
            return false;
        }
        task.queued = true;
        queue.addLast(task);
        userQueues.computeIfAbsent(task.userKey, key -> new ArrayDeque<>()).addLast(task);
        metrics.enqueued(task.identity());
        lock.notifyAll();
        return true;
    }

    /**
     * 选择下一个可执行任务：先过滤达到每用户/每 Run 配额的队列，再在剩余用户中选择
     * 当前活跃任务数最少者；同活跃数按入队序号 FIFO。
     */
    ToolTaskEntry selectNext(int maxConcurrency, int runningCount, int maxPerUser, int maxPerRun,
                             RunQuotaTracker quotas) {
        if (runningCount >= maxConcurrency) {
            return null;
        }
        ToolTaskEntry best = null;
        int bestUserActive = Integer.MAX_VALUE;
        int bestRunActive = Integer.MAX_VALUE;
        for (Map.Entry<String, Deque<ToolTaskEntry>> entry : userQueues.entrySet()) {
            Deque<ToolTaskEntry> tasks = entry.getValue();
            if (tasks == null || tasks.isEmpty()) {
                continue;
            }
            int userActive = quotas.userActive(entry.getKey());
            if (userActive >= maxPerUser) {
                continue;
            }
            ToolTaskEntry candidate = null;
            int candidateRunActive = Integer.MAX_VALUE;
            for (ToolTaskEntry task : tasks) {
                int runActive = quotas.runActive(task.runKey);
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

    void remove(ToolTaskEntry task) {
        if (!task.queued) {
            return;
        }
        task.queued = false;
        queue.remove(task);
        Deque<ToolTaskEntry> tasks = userQueues.get(task.userKey);
        if (tasks != null) {
            tasks.remove(task);
            if (tasks.isEmpty()) {
                userQueues.remove(task.userKey);
            }
        }
        metrics.dequeued(task.identity(), task.queueWaitMs());
    }

    List<ToolTaskEntry> removeByRun(String runKey) {
        List<ToolTaskEntry> cancelled = new ArrayList<>();
        for (ToolTaskEntry task : new ArrayList<>(queue)) {
            if (runKey.equals(task.runKey)) {
                remove(task);
                cancelled.add(task);
            }
        }
        return cancelled;
    }

    /** 移除并返回所有排队超时任务；由超时调度器在共享锁内调用。 */
    List<ToolTaskEntry> expire(long timeoutNanos, long nowNanos) {
        List<ToolTaskEntry> expired = new ArrayList<>();
        for (ToolTaskEntry task : queue) {
            if (nowNanos - task.enqueuedAtNanos >= timeoutNanos) {
                expired.add(task);
            }
        }
        for (ToolTaskEntry task : expired) {
            remove(task);
        }
        if (!expired.isEmpty()) {
            lock.notifyAll();
        }
        return expired;
    }

    List<ToolTaskEntry> drainAll() {
        List<ToolTaskEntry> drained = new ArrayList<>(queue);
        queue.clear();
        userQueues.clear();
        return drained;
    }

    int size() {
        return queue.size();
    }
}
