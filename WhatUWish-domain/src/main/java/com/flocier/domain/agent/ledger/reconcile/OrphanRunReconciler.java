package com.flocier.domain.agent.ledger.reconcile;

import com.flocier.domain.agent.ledger.model.entity.RunLedgerStats;
import com.flocier.domain.agent.ledger.model.vo.SessionLedgerStatus;
import lombok.extern.slf4j.Slf4j;
import org.apache.commons.lang3.StringUtils;

import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * 启动对账器：把上一个进程遗留的运行态孤儿一次性收敛到终态。
 *
 * <p>执行态只存在于 JVM 内存，kill -9 / OOM / 滚动发布都会留下三类孤儿：</p>
 * <ul>
 *   <li>Z1：{@code run_ledger.status='RUNNING'} 且早于宽限窗，前端会永远显示“运行中”；</li>
 *   <li>Z2：父 Run 已终态但 {@code tool_invocation_ledger.status='RUNNING'}，工具卡永远转圈；</li>
 *   <li>Z3：{@code session_ledger} 的 run 计数/状态与 run_ledger 事实不一致。</li>
 * </ul>
 *
 * <p>本项目 Run 状态没有 STOPPED：Z1 收敛为 CANCELLED（前端按既有“已停止/取消”展示），
 * 工具调用收敛为 ERROR。所有更新都带 {@code status='RUNNING'} CAS，重复执行 0 变更。</p>
 *
 * <p>单实例默认执行；多实例滚动发布可能误杀其它实例正在执行的任务，部署时须通过
 * {@code ledger.reconcile.enabled=false} 关闭。</p>
 */
@Slf4j
public final class OrphanRunReconciler {

    public static final String ERROR_CODE_SERVER_RESTART = "SERVER_RESTART";
    public static final String ERROR_MESSAGE_SERVER_RESTART = "server restarted";
    public static final String ERROR_MESSAGE_PARENT_RUN_TERMINATED = "parent run terminated";

    public static final long DEFAULT_GRACE_SECONDS = 300L;
    public static final int DEFAULT_BATCH_SIZE = 500;
    public static final int DEFAULT_MAX_PAGES = 200;

    private final LedgerReconcilePort port;
    private final long graceMillis;
    private final int batchSize;
    private final int maxPages;

    public OrphanRunReconciler(LedgerReconcilePort port) {
        this(port, DEFAULT_GRACE_SECONDS, DEFAULT_BATCH_SIZE, DEFAULT_MAX_PAGES);
    }

    public OrphanRunReconciler(LedgerReconcilePort port, long graceSeconds, int batchSize, int maxPages) {
        if (port == null) {
            throw new IllegalArgumentException("LedgerReconcilePort must not be null");
        }
        this.port = port;
        this.graceMillis = Math.max(0L, graceSeconds) * 1_000L;
        this.batchSize = batchSize <= 0 ? DEFAULT_BATCH_SIZE : batchSize;
        // 硬上限 200 页：即使配置误填更大值，也不能在启动期无限扫描大表。
        this.maxPages = maxPages <= 0 ? DEFAULT_MAX_PAGES : Math.min(maxPages, DEFAULT_MAX_PAGES);
    }

    /** @param now 启动时刻；为空时取当前时间。 */
    public ReconcileReport reconcile(Instant now) {
        Instant settledNow = now == null ? Instant.now() : now;
        Instant cutoff = settledNow.minusMillis(graceMillis);
        ReconcileReport report = new ReconcileReport();
        report.setCutoff(cutoff);
        Set<String> touchedSessionIds = new LinkedHashSet<>();

        // 顺序是契约：Z2 依赖“父 Run 已终态”，Z1 必须先收敛本次遗留的孤儿 Run。
        reconcileOrphanRuns(cutoff, settledNow, report, touchedSessionIds);
        reconcileOrphanTools(cutoff, settledNow, report);
        reconcileSessions(settledNow, report, touchedSessionIds);

        report.setFinishedAt(Instant.now());
        log.info("ledger reconcile summary, cutoff={}, scannedRuns={}, convergedRuns={}, scannedTools={}, "
                        + "convergedTools={}, scannedSessions={}, convergedSessions={}, errors={}",
                cutoff, report.getRunScanned(), report.getRunConverged(),
                report.getToolScanned(), report.getToolConverged(),
                report.getSessionScanned(), report.getSessionConverged(), report.getErrors().size());
        return report;
    }

    /** Z1：孤儿 Run → CANCELLED，并记下会话用于 Z3 重算。 */
    private void reconcileOrphanRuns(Instant cutoff, Instant now, ReconcileReport report,
                                     Set<String> touchedSessionIds) {
        long afterId = 0L;
        for (int page = 0; page < maxPages; page++) {
            List<LedgerReconcilePort.RunningRun> batch;
            try {
                batch = port.findRunningRunsStartedBefore(cutoff, afterId, batchSize);
            } catch (Exception e) {
                report.addError("run_scan", e);
                return;
            }
            if (batch == null || batch.isEmpty()) {
                return;
            }
            report.addRunScanned(batch.size());
            for (LedgerReconcilePort.RunningRun run : batch) {
                if (run == null || StringUtils.isBlank(run.runId())) {
                    continue;
                }
                try {
                    Long durationMs = run.startedAt() == null
                            ? null : Math.max(0L, Duration.between(run.startedAt(), now).toMillis());
                    int updated = port.cancelRunningRun(run.runId(), ERROR_CODE_SERVER_RESTART,
                            ERROR_MESSAGE_SERVER_RESTART, now, durationMs);
                    if (updated > 0) {
                        report.addRunConverged(updated);
                        if (StringUtils.isNotBlank(run.sessionId())) {
                            touchedSessionIds.add(run.sessionId());
                        }
                    }
                } catch (Exception e) {
                    report.addError("run_settle#" + run.runId(), e);
                }
            }
            afterId = batch.get(batch.size() - 1).id();
            if (batch.size() < batchSize) {
                return;
            }
        }
        log.warn("ledger reconcile run scan reached maxPages={}, remaining orphans wait for next startup",
                maxPages);
    }

    /** Z2：父 Run 已终态但工具仍 RUNNING → ERROR（项目工具状态无 INTERRUPTED 枚举）。 */
    private void reconcileOrphanTools(Instant cutoff, Instant now, ReconcileReport report) {
        long afterId = 0L;
        for (int page = 0; page < maxPages; page++) {
            List<LedgerReconcilePort.RunningTool> batch;
            try {
                batch = port.findRunningToolsWithTerminalRun(cutoff, afterId, batchSize);
            } catch (Exception e) {
                report.addError("tool_scan", e);
                return;
            }
            if (batch == null || batch.isEmpty()) {
                return;
            }
            report.addToolScanned(batch.size());
            for (LedgerReconcilePort.RunningTool tool : batch) {
                if (tool == null || StringUtils.isBlank(tool.toolInvocationId())) {
                    continue;
                }
                try {
                    int updated = port.failRunningTool(tool.toolInvocationId(), ERROR_CODE_SERVER_RESTART,
                            ERROR_MESSAGE_PARENT_RUN_TERMINATED, now);
                    if (updated > 0) {
                        report.addToolConverged(updated);
                    }
                } catch (Exception e) {
                    report.addError("tool_settle#" + tool.toolInvocationId(), e);
                }
            }
            afterId = batch.get(batch.size() - 1).id();
            if (batch.size() < batchSize) {
                return;
            }
        }
        log.warn("ledger reconcile tool scan reached maxPages={}, remaining orphans wait for next startup",
                maxPages);
    }

    /** Z3：先重算 Z1 触及的会话，再分页扫描计数漂移会话；以 run_ledger 为准。 */
    private void reconcileSessions(Instant now, ReconcileReport report, Set<String> touchedSessionIds) {
        for (String sessionId : touchedSessionIds) {
            reconcileOneSession(sessionId, now, report);
        }

        long afterId = 0L;
        for (int page = 0; page < maxPages; page++) {
            List<LedgerReconcilePort.SessionMismatch> batch;
            try {
                batch = port.findSessionsWithAggregateMismatch(afterId, batchSize);
            } catch (Exception e) {
                report.addError("session_scan", e);
                return;
            }
            if (batch == null || batch.isEmpty()) {
                return;
            }
            for (LedgerReconcilePort.SessionMismatch mismatch : batch) {
                if (mismatch == null || StringUtils.isBlank(mismatch.sessionId())) {
                    continue;
                }
                reconcileOneSession(mismatch.sessionId(), now, report);
            }
            afterId = batch.get(batch.size() - 1).id();
            if (batch.size() < batchSize) {
                return;
            }
        }
        log.warn("ledger reconcile session scan reached maxPages={}, remaining mismatches wait for next startup",
                maxPages);
    }

    private void reconcileOneSession(String sessionId, Instant now, ReconcileReport report) {
        report.addSessionScanned(1);
        try {
            LedgerReconcilePort.SessionAggregate aggregate = port.loadSessionRunAggregate(sessionId);
            if (aggregate == null) {
                return;
            }
            String status = targetSessionStatus(aggregate.latestRunStatus());
            int updated = port.updateSessionRunAggregate(sessionId, aggregate.runCount(),
                    aggregate.finishedRunCount(), aggregate.failedRunCount(), status, now);
            if (updated > 0) {
                report.addSessionConverged(updated);
            }
        } catch (Exception e) {
            report.addError("session_settle#" + sessionId, e);
        }
    }

    /**
     * 会话状态映射沿用 LedgerRecordingService 的既有语义：
     * FAILED/ERROR → FAILED，COMPLETED → COMPLETED，其余（含 CANCELLED、RUNNING、空）→ ACTIVE。
     * CANCELLED 不把会话标记为失败，用户仍可继续对话。
     */
    static String targetSessionStatus(String latestRunStatus) {
        if (RunLedgerStats.isFailedStatus(latestRunStatus)) {
            return SessionLedgerStatus.FAILED.name();
        }
        if (RunLedgerStats.isCompletedStatus(latestRunStatus)) {
            return SessionLedgerStatus.COMPLETED.name();
        }
        return SessionLedgerStatus.ACTIVE.name();
    }
}
