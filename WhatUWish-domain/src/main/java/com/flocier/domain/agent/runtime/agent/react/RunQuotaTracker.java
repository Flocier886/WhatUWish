package com.flocier.domain.agent.runtime.agent.react;

import java.util.HashMap;
import java.util.Map;

/**
 * 每 Run / 每用户活跃配额计数。
 *
 * <p>所有方法都由 {@link ReActToolBatchExecutor} 的共享锁保护，调用方需持有该锁；
 * 本类不单独加锁，以保持与调度循环、队列操作的原子性。</p>
 */
final class RunQuotaTracker {

    private final Map<String, Integer> activeByUser = new HashMap<>();
    private final Map<String, Integer> activeByRun = new HashMap<>();

    int userActive(String userKey) {
        return activeByUser.getOrDefault(userKey, 0);
    }

    int runActive(String runKey) {
        return activeByRun.getOrDefault(runKey, 0);
    }

    void acquire(String userKey, String runKey) {
        increment(activeByUser, userKey);
        increment(activeByRun, runKey);
    }

    void release(String userKey, String runKey) {
        decrement(activeByUser, userKey);
        decrement(activeByRun, runKey);
    }

    void clear() {
        activeByUser.clear();
        activeByRun.clear();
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
}
