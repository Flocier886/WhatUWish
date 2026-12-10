package com.flocier.infrastructure.dao.reconcile;

import com.flocier.domain.agent.ledger.reconcile.LedgerReconcilePort;
import com.flocier.infrastructure.dao.IRunLedgerDao;
import com.flocier.infrastructure.dao.ISessionLedgerDao;
import com.flocier.infrastructure.dao.IToolInvocationLedgerDao;
import com.flocier.infrastructure.dao.po.RunLedgerPO;
import com.flocier.infrastructure.dao.po.SessionAggregatePO;
import com.flocier.infrastructure.dao.po.ToolInvocationLedgerPO;
import jakarta.annotation.Resource;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Repository;

import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;

/**
 * 启动对账端口的 MyBatis 适配器。
 * 只复用/新增 run_ledger、tool_invocation_ledger、session_ledger 的定向 SQL；
 * 不触碰 artifact、runtime event 或预览协议。
 */
@Repository
@ConditionalOnProperty(prefix = "ledger.persistence", name = "type", havingValue = "mysql")
public class MybatisLedgerReconcileDao implements LedgerReconcilePort {

    @Resource
    private IRunLedgerDao runLedgerDao;

    @Resource
    private IToolInvocationLedgerDao toolInvocationLedgerDao;

    @Resource
    private ISessionLedgerDao sessionLedgerDao;

    @Override
    public List<RunningRun> findRunningRunsStartedBefore(Instant cutoff, long afterId, int limit) {
        return runLedgerDao.queryRunningRunsStartedBefore(toLocalDateTime(cutoff), afterId, limit).stream()
                .map(this::toRunningRun)
                .toList();
    }

    @Override
    public int cancelRunningRun(String runId, String errorCode, String errorMessage,
                                Instant finishedAt, Long durationMs) {
        return runLedgerDao.cancelRunningRun(runId, errorCode, errorMessage,
                toLocalDateTime(finishedAt), durationMs);
    }

    @Override
    public List<RunningTool> findRunningToolsWithTerminalRun(Instant cutoff, long afterId, int limit) {
        return toolInvocationLedgerDao.queryRunningToolsWithTerminalRun(toLocalDateTime(cutoff), afterId, limit)
                .stream()
                .map(this::toRunningTool)
                .toList();
    }

    @Override
    public int failRunningTool(String toolInvocationId, String errorCode, String errorMessage, Instant finishedAt) {
        return toolInvocationLedgerDao.failRunningTool(toolInvocationId, errorCode, errorMessage,
                toLocalDateTime(finishedAt));
    }

    @Override
    public List<SessionMismatch> findSessionsWithAggregateMismatch(long afterId, int limit) {
        return sessionLedgerDao.querySessionsWithAggregateMismatch(afterId, limit).stream()
                .map(row -> new SessionMismatch(row.getId() == null ? 0L : row.getId(), row.getSessionId()))
                .toList();
    }

    @Override
    public SessionAggregate loadSessionRunAggregate(String sessionId) {
        SessionAggregatePO row = sessionLedgerDao.querySessionRunAggregate(sessionId);
        if (row == null) {
            return null;
        }
        return new SessionAggregate(defaultInt(row.getRunCount()), defaultInt(row.getFinishedRunCount()),
                defaultInt(row.getFailedRunCount()), row.getLatestStatus());
    }

    @Override
    public int updateSessionRunAggregate(String sessionId, int runCount, int finishedRunCount,
                                         int failedRunCount, String status, Instant updatedAt) {
        return sessionLedgerDao.updateSessionRunAggregate(sessionId, runCount, finishedRunCount,
                failedRunCount, status, toLocalDateTime(updatedAt));
    }

    private RunningRun toRunningRun(RunLedgerPO po) {
        return new RunningRun(po.getId() == null ? 0L : po.getId(), po.getRunId(), po.getSessionId(),
                toInstant(po.getStartedAt()));
    }

    private RunningTool toRunningTool(ToolInvocationLedgerPO po) {
        return new RunningTool(po.getId() == null ? 0L : po.getId(), po.getToolInvocationId(),
                toInstant(po.getStartedAt()));
    }

    private int defaultInt(Integer value) {
        return value == null ? 0 : value;
    }

    private LocalDateTime toLocalDateTime(Instant instant) {
        return instant == null ? null : LocalDateTime.ofInstant(instant, ZoneId.systemDefault());
    }

    private Instant toInstant(LocalDateTime value) {
        return value == null ? null : value.atZone(ZoneId.systemDefault()).toInstant();
    }
}
