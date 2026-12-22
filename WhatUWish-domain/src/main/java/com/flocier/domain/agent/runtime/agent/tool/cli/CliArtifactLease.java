package com.flocier.domain.agent.runtime.agent.tool.cli;

import java.io.IOException;
import java.nio.file.Path;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.locks.ReentrantLock;

/**
 * 进程内目录级 lease：同一目录同时只允许一次捕获，避免前后快照交叉归属。
 * 不引入分布式锁；锁不跨进程，符合本仓单实例部署语义。
 *
 * <p>OM-07：锁表按 workspace 根引用计数，最后一个持有者/等待者释放后立即移除条目，
 * 长期运行不会随历史工作区数量无界增长。获取与释放通过 {@link ConcurrentHashMap#compute}
 * 串行化同一 key 的引用计数，等待者在 {@code tryLock} 前已计入引用，因此活跃或排队期间
 * 条目不会被提前淘汰。</p>
 *
 * <p>OM-08：lease 同时是本次捕获的归属令牌。并行写入工作区的非 CLI/browser 工具通过
 * {@link #claimExternalWrite(Path, Path)} 在写文件前登记路径；workspace-diff / 声明式捕获
 * 在收集候选时排除这些路径，避免把并行 {@code workspace_write} 等写入误归属为 CLI 产物。</p>
 */
public final class CliArtifactLease implements AutoCloseable {
    private static final Map<String, LeaseEntry> LOCKS = new ConcurrentHashMap<>();

    private final String key;
    private final LeaseEntry entry;
    private final Set<Path> externalWrites = ConcurrentHashMap.newKeySet();
    private final AtomicBoolean closed = new AtomicBoolean();

    private CliArtifactLease(String key, LeaseEntry entry) {
        this.key = key;
        this.entry = entry;
    }

    public static CliArtifactLease acquire(Path root, long timeoutMillis) throws CliCaptureException {
        if (root == null) {
            throw new CliCaptureException(CliArtifactFailure.CAPTURE_OUTSIDE_WORKSPACE);
        }
        String key = key(root);
        LeaseEntry entry = LOCKS.compute(key, (ignored, existing) -> {
            LeaseEntry target = existing == null ? new LeaseEntry() : existing;
            target.references++;
            return target;
        });
        boolean acquired;
        try {
            acquired = entry.lock.tryLock(Math.max(0L, timeoutMillis), TimeUnit.MILLISECONDS);
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            acquired = false;
        }
        if (!acquired) {
            releaseReference(key, entry);
            throw new CliCaptureException(CliArtifactFailure.CAPTURE_BUSY,
                    CliArtifactFailure.CAPTURE_BUSY.message(), Map.of());
        }
        CliArtifactLease lease = new CliArtifactLease(key, entry);
        entry.activeLeases.add(lease);
        return lease;
    }

    @Override
    public void close() {
        if (!closed.compareAndSet(false, true)) {
            return;
        }
        try {
            entry.activeLeases.remove(this);
            entry.lock.unlock();
        } finally {
            releaseReference(key, entry);
        }
    }

    /**
     * 非 CLI/browser 工具在工作区写文件前登记归属：当前没有活跃捕获租约时是空操作；
     * 存在活跃租约时把目标路径记入其外部写入集合，由捕获阶段排除。
     */
    public static void claimExternalWrite(Path workspaceRoot, Path target) {
        if (workspaceRoot == null || target == null) return;
        LeaseEntry entry = LOCKS.get(key(workspaceRoot));
        if (entry == null || entry.activeLeases.isEmpty()) return;
        Path normalized = target.toAbsolutePath().normalize();
        for (CliArtifactLease lease : entry.activeLeases) {
            lease.externalWrites.add(normalized);
        }
    }

    /** 当前捕获租约是否记录过该路径由并行非 CLI 写入；供 materializer 排除候选。 */
    public boolean isExternallyClaimed(Path path) {
        if (path == null) return false;
        if (externalWrites.isEmpty()) return false;
        Path normalized = path.toAbsolutePath().normalize();
        if (externalWrites.contains(normalized)) return true;
        try {
            return externalWrites.contains(path.toRealPath());
        } catch (IOException unavailable) {
            return false;
        }
    }

    /** 当前锁表条目数（诊断/测试用）；空闲工作区释放后应回落。 */
    public static int trackedRootCount() {
        return LOCKS.size();
    }

    /** 当前活跃（已获锁）的租约数（诊断/测试用）。 */
    public static int activeLeaseCount() {
        int count = 0;
        for (LeaseEntry entry : LOCKS.values()) count += entry.activeLeases.size();
        return count;
    }

    private static void releaseReference(String key, LeaseEntry entry) {
        LOCKS.computeIfPresent(key, (ignored, existing) -> {
            if (existing != entry) return existing;
            existing.references--;
            return existing.references <= 0 ? null : existing;
        });
    }

    private static String key(Path root) {
        return root.toAbsolutePath().normalize().toString();
    }

    private static final class LeaseEntry {
        private final ReentrantLock lock = new ReentrantLock(true);
        private final Set<CliArtifactLease> activeLeases = ConcurrentHashMap.newKeySet();
        /** 仅在 LOCKS.compute / computeIfPresent 内修改，保证同 key 原子。 */
        private int references;
    }
}
