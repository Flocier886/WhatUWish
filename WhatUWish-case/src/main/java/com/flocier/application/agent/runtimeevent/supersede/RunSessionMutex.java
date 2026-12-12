package com.flocier.application.agent.runtimeevent.supersede;

import org.springframework.stereotype.Component;

import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.locks.ReentrantLock;

/**
 * 同一会话内 run 启动 / supersede / revert 的进程内串行化。
 *
 * <p>与 {@code RunCancellationRegistry} 的会话门互补：会话门阻止两个活跃 Run 并发，
 * 本锁进一步保证“校验尾部 → 标记旧 Run → 创建新 Run”不会被同会话请求交叉。
 * 锁按 sessionId 常驻，数量与活跃会话数同阶；不做主动清理，避免清理与使用竞态。</p>
 */
@Component
public class RunSessionMutex {

    private final ConcurrentHashMap<String, ReentrantLock> locks = new ConcurrentHashMap<>();

    public ReentrantLock lockFor(String sessionId) {
        String key = sessionId == null ? "" : sessionId;
        return locks.computeIfAbsent(key, ignored -> new ReentrantLock());
    }
}
