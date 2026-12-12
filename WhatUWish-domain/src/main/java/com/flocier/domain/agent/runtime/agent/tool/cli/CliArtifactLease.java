package com.flocier.domain.agent.runtime.agent.tool.cli;

import java.nio.file.Path;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.locks.ReentrantLock;

/**
 * 进程内目录级 lease：同一目录同时只允许一次捕获，避免前后快照交叉归属。
 * 不引入分布式锁；锁不跨进程，符合本仓单实例部署语义。
 */
public final class CliArtifactLease implements AutoCloseable {
    private static final Map<String, ReentrantLock> LOCKS = new ConcurrentHashMap<>();

    private final ReentrantLock lock;
    private boolean closed;

    private CliArtifactLease(ReentrantLock lock) {
        this.lock = lock;
    }

    public static CliArtifactLease acquire(Path root, long timeoutMillis) throws CliCaptureException {
        if (root == null) {
            throw new CliCaptureException(CliArtifactFailure.CAPTURE_OUTSIDE_WORKSPACE);
        }
        String key = root.toAbsolutePath().normalize().toString();
        ReentrantLock lock = LOCKS.computeIfAbsent(key, ignored -> new ReentrantLock(true));
        boolean acquired;
        try {
            acquired = lock.tryLock(Math.max(0L, timeoutMillis), TimeUnit.MILLISECONDS);
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            acquired = false;
        }
        if (!acquired) {
            throw new CliCaptureException(CliArtifactFailure.CAPTURE_BUSY,
                    CliArtifactFailure.CAPTURE_BUSY.message(), Map.of());
        }
        return new CliArtifactLease(lock);
    }

    @Override
    public void close() {
        if (!closed) {
            closed = true;
            lock.unlock();
        }
    }
}
