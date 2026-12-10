package com.flocier.domain.agent.ledger.reconcile;

import java.time.Instant;
import java.util.List;

/**
 * 启动对账所需的持久化端口。
 *
 * <p>只暴露「扫描运行态孤儿」与「收敛终态」两类最小能力，具体 SQL 与事务语义由
 * infrastructure 适配器实现。所有终态更新都必须带 {@code status='RUNNING'} CAS，
 * 保证对账可重复执行且不会覆盖已经落地的终态。</p>
 */
public interface LedgerReconcilePort {

    /**
     * 扫描启动前遗留的 RUNNING Run。
     *
     * @param cutoff  只返回 {@code started_at < cutoff} 的行；started_at 为空视为孤儿
     * @param afterId 键集游标（run_ledger.id），首次传 0
     * @param limit   单页上限
     */
    List<RunningRun> findRunningRunsStartedBefore(Instant cutoff, long afterId, int limit);

    /**
     * 将仍为 RUNNING 的 Run CAS 收敛为 CANCELLED，并写 finished_at / duration。
     *
     * @return 实际更新行数；0 表示已被其它路径收敛，调用方不得重复计数
     */
    int cancelRunningRun(String runId, String errorCode, String errorMessage,
                         Instant finishedAt, Long durationMs);

    /**
     * 扫描父 Run 已终态、自身仍 RUNNING 的工具调用。
     *
     * @param cutoff  只返回 {@code started_at < cutoff} 或 started_at 为空的行
     * @param afterId 键集游标（tool_invocation_ledger.id），首次传 0
     */
    List<RunningTool> findRunningToolsWithTerminalRun(Instant cutoff, long afterId, int limit);

    /**
     * 将仍为 RUNNING 的工具调用 CAS 收敛为 ERROR。
     *
     * @return 实际更新行数
     */
    int failRunningTool(String toolInvocationId, String errorCode, String errorMessage, Instant finishedAt);

    /**
     * 扫描会话聚合与 run_ledger 事实不一致的 session。
     *
     * @param afterId 键集游标（session_ledger.id），首次传 0
     */
    List<SessionMismatch> findSessionsWithAggregateMismatch(long afterId, int limit);

    /**
     * 以 run_ledger 为准重算会话聚合；会话不存在时返回 null。
     */
    SessionAggregate loadSessionRunAggregate(String sessionId);

    /**
     * 仅当计数或状态与目标值不同才更新；返回 0 表示幂等无变更。
     * ARCHIVED 状态不覆盖。
     */
    int updateSessionRunAggregate(String sessionId, int runCount, int finishedRunCount,
                                  int failedRunCount, String status, Instant updatedAt);

    record RunningRun(long id, String runId, String sessionId, Instant startedAt) {
    }

    record RunningTool(long id, String toolInvocationId, Instant startedAt) {
    }

    record SessionMismatch(long id, String sessionId) {
    }

    record SessionAggregate(int runCount, int finishedRunCount, int failedRunCount, String latestRunStatus) {
    }
}
