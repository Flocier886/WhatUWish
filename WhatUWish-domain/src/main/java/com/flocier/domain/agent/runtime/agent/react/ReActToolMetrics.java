package com.flocier.domain.agent.runtime.agent.react;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.LongAdder;

/**
 * ReAct 工具执行器的进程内指标。
 *
 * <p>只保存计数与耗时，不接收工具参数、observation 或任何正文内容。
 * 指标按 runId 聚合，并携带 userId/traceId 供管理员查询过滤。</p>
 */
final class ReActToolMetrics {

    private final int maxRuns;
    private final ConcurrentHashMap<String, RunMetric> runs = new ConcurrentHashMap<>();
    private final LongAdder submitted = new LongAdder();
    private final LongAdder completed = new LongAdder();
    private final LongAdder failed = new LongAdder();
    private final LongAdder rejected = new LongAdder();
    private final LongAdder timeout = new LongAdder();
    private final LongAdder cancelled = new LongAdder();
    private final LongAdder queueWaitSum = new LongAdder();
    private final AtomicLong queueWaitMax = new AtomicLong(0);
    private final LongAdder durationSum = new LongAdder();
    private final AtomicLong durationMax = new AtomicLong(0);
    private final AtomicInteger active = new AtomicInteger();
    private final AtomicInteger queueDepth = new AtomicInteger();

    ReActToolMetrics() {
        this(2048);
    }

    ReActToolMetrics(int maxRuns) {
        this.maxRuns = Math.max(16, maxRuns);
    }

    void enqueued(ReActToolBatchExecutor.Identity identity) {
        submitted.increment();
        queueDepth.incrementAndGet();
        RunMetric metric = run(identity);
        metric.submitted.increment();
        metric.queueDepth.incrementAndGet();
        metric.touched();
    }

    void dequeued(ReActToolBatchExecutor.Identity identity, long waitMs) {
        queueDepth.decrementAndGet();
        RunMetric metric = run(identity);
        metric.queueDepth.decrementAndGet();
        metric.queueWait(waitMs);
        metric.touched();
        queueWaitSum.add(Math.max(0L, waitMs));
        queueWaitMax.accumulateAndGet(Math.max(0L, waitMs), Math::max);
    }

    void started(ReActToolBatchExecutor.Identity identity) {
        active.incrementAndGet();
        RunMetric metric = run(identity);
        metric.active.incrementAndGet();
        metric.touched();
    }

    void finished(ReActToolBatchExecutor.Identity identity, long durationMs, boolean success, boolean wasCancelled) {
        active.decrementAndGet();
        RunMetric metric = run(identity);
        metric.active.decrementAndGet();
        metric.duration(durationMs);
        metric.touched();
        durationSum.add(Math.max(0L, durationMs));
        durationMax.accumulateAndGet(Math.max(0L, durationMs), Math::max);
        if (wasCancelled) {
            cancelled.increment();
            metric.cancelled.increment();
        } else if (success) {
            completed.increment();
            metric.completed.increment();
        } else {
            failed.increment();
            metric.failed.increment();
        }
    }

    void rejected(ReActToolBatchExecutor.Identity identity, long waitMs) {
        rejected.increment();
        RunMetric metric = run(identity);
        metric.rejected.increment();
        metric.queueWait(waitMs);
        metric.touched();
        queueWaitSum.add(Math.max(0L, waitMs));
        queueWaitMax.accumulateAndGet(Math.max(0L, waitMs), Math::max);
    }

    void timeout(ReActToolBatchExecutor.Identity identity, long waitMs) {
        timeout.increment();
        RunMetric metric = run(identity);
        metric.timeout.increment();
        metric.queueWait(waitMs);
        metric.touched();
        queueWaitSum.add(Math.max(0L, waitMs));
        queueWaitMax.accumulateAndGet(Math.max(0L, waitMs), Math::max);
    }

    void cancelledQueued(ReActToolBatchExecutor.Identity identity, long waitMs) {
        cancelled.increment();
        RunMetric metric = run(identity);
        metric.cancelled.increment();
        metric.queueWait(waitMs);
        metric.touched();
        queueWaitSum.add(Math.max(0L, waitMs));
        queueWaitMax.accumulateAndGet(Math.max(0L, waitMs), Math::max);
    }

    int active() {
        return active.get();
    }

    int queueDepth() {
        return queueDepth.get();
    }

    Map<String, Object> snapshot(String userId, String runId, String traceId, int limit) {
        int effectiveLimit = Math.max(1, Math.min(500, limit));
        evictIfNecessary();
        List<RunMetric> selected = new ArrayList<>();
        for (RunMetric metric : runs.values()) {
            if (matches(metric, userId, runId, traceId)) {
                selected.add(metric);
            }
        }
        selected.sort(Comparator.comparingLong((RunMetric metric) -> metric.lastTouched).reversed());

        List<Map<String, Object>> entries = new ArrayList<>();
        for (RunMetric metric : selected) {
            if (entries.size() >= effectiveLimit) {
                break;
            }
            entries.add(metric.toMap());
        }

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("active", active.get());
        result.put("queueDepth", queueDepth.get());
        Map<String, Object> totals = new LinkedHashMap<>();
        totals.put("submitted", submitted.sum());
        totals.put("completed", completed.sum());
        totals.put("failed", failed.sum());
        totals.put("rejected", rejected.sum());
        totals.put("timeout", timeout.sum());
        totals.put("cancelled", cancelled.sum());
        totals.put("queueWaitMs", summary(queueWaitSum.sum(), queueWaitMax.get(), submitted.sum()));
        totals.put("durationMs", summary(durationSum.sum(), durationMax.get(), completed.sum() + failed.sum() + cancelled.sum()));
        result.put("totals", totals);
        result.put("runs", entries);
        return result;
    }

    private Map<String, Object> summary(long sum, long max, long count) {
        Map<String, Object> summary = new LinkedHashMap<>();
        summary.put("sum", sum);
        summary.put("max", max);
        summary.put("avg", count <= 0 ? 0L : sum / count);
        return summary;
    }

    private boolean matches(RunMetric metric, String userId, String runId, String traceId) {
        if (userId != null && !userId.isBlank() && !userId.equals(metric.userId)) {
            return false;
        }
        if (runId != null && !runId.isBlank() && !runId.equals(metric.runId)) {
            return false;
        }
        return traceId == null || traceId.isBlank() || traceId.equals(metric.traceId);
    }

    private RunMetric run(ReActToolBatchExecutor.Identity identity) {
        String key = metricsKey(identity);
        RunMetric metric = runs.computeIfAbsent(key, ignored -> new RunMetric(identity));
        metric.userId = identity.userId();
        metric.traceId = identity.traceId();
        return metric;
    }

    /**
     * D250：匿名任务（无 runId）的聚合 key 不再拼接明文 userId/traceId，
     * 也不落成易碰撞的 {@code null::null}；用规范化身份的单向摘要分组。
     * 有 runId 时保持原 key，不改变既有聚合与过滤语义。
     */
    private static String metricsKey(ReActToolBatchExecutor.Identity identity) {
        if (identity.runId() != null && !identity.runId().isBlank()) {
            return identity.runId();
        }
        String user = identity.userId() == null ? "" : identity.userId();
        String trace = identity.traceId() == null ? "" : identity.traceId();
        return "anon:" + sha256(user.length() + ":" + user + ":" + trace);
    }

    private static String sha256(String value) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(value.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException unavailable) {
            throw new IllegalStateException("SHA-256 unavailable", unavailable);
        }
    }

    private void evictIfNecessary() {
        if (runs.size() <= maxRuns) {
            return;
        }
        List<Map.Entry<String, RunMetric>> candidates = new ArrayList<>(runs.entrySet());
        candidates.sort(Comparator.comparingLong(entry -> entry.getValue().lastTouched));
        int remove = runs.size() - maxRuns;
        for (Map.Entry<String, RunMetric> entry : candidates) {
            if (remove <= 0) {
                break;
            }
            RunMetric metric = entry.getValue();
            if (metric.active.get() == 0 && metric.queueDepth.get() == 0) {
                runs.remove(entry.getKey(), metric);
                remove--;
            }
        }
    }

    private static final class RunMetric {
        private volatile String userId;
        private final String runId;
        private volatile String traceId;
        private volatile long lastTouched = System.currentTimeMillis();
        private final AtomicInteger active = new AtomicInteger();
        private final AtomicInteger queueDepth = new AtomicInteger();
        private final LongAdder submitted = new LongAdder();
        private final LongAdder completed = new LongAdder();
        private final LongAdder failed = new LongAdder();
        private final LongAdder rejected = new LongAdder();
        private final LongAdder timeout = new LongAdder();
        private final LongAdder cancelled = new LongAdder();
        private final LongAdder queueWaitSum = new LongAdder();
        private final AtomicLong queueWaitMax = new AtomicLong(0);
        private final LongAdder durationSum = new LongAdder();
        private final AtomicLong durationMax = new AtomicLong(0);

        private RunMetric(ReActToolBatchExecutor.Identity identity) {
            this.userId = identity.userId();
            this.runId = identity.runId();
            this.traceId = identity.traceId();
        }

        private void touched() {
            lastTouched = System.currentTimeMillis();
        }

        private void queueWait(long waitMs) {
            long value = Math.max(0L, waitMs);
            queueWaitSum.add(value);
            queueWaitMax.accumulateAndGet(value, Math::max);
        }

        private void duration(long durationMs) {
            long value = Math.max(0L, durationMs);
            durationSum.add(value);
            durationMax.accumulateAndGet(value, Math::max);
        }

        private Map<String, Object> toMap() {
            Map<String, Object> map = new LinkedHashMap<>();
            map.put("userId", userId);
            map.put("runId", runId);
            map.put("traceId", traceId);
            map.put("active", active.get());
            map.put("queueDepth", queueDepth.get());
            map.put("submitted", submitted.sum());
            map.put("completed", completed.sum());
            map.put("failed", failed.sum());
            map.put("rejected", rejected.sum());
            map.put("timeout", timeout.sum());
            map.put("cancelled", cancelled.sum());
            map.put("queueWaitMs", summary(queueWaitSum.sum(), queueWaitMax.get(), submitted.sum()));
            map.put("durationMs", summary(durationSum.sum(), durationMax.get(),
                    completed.sum() + failed.sum() + cancelled.sum()));
            map.put("lastTouched", lastTouched);
            return map;
        }

        private Map<String, Object> summary(long sum, long max, long count) {
            Map<String, Object> summary = new LinkedHashMap<>();
            summary.put("sum", sum);
            summary.put("max", max);
            summary.put("avg", count <= 0 ? 0L : sum / count);
            return summary;
        }
    }
}
