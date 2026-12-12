package com.flocier.domain.agent.ledger.adapter.repository;

import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerStats;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

public interface IRunLedgerRepository {

    /** 新增一条 run 账本记录。 */
    void save(RunLedgerEntity entity);

    /** 按 runId 更新已有 run 账本记录。 */
    void update(RunLedgerEntity entity);

    /** 根据 runId 查询执行主记录。 */
    Optional<RunLedgerEntity> findByRunId(String runId);

    /** 根据 requestId 查询执行主记录。 */
    Optional<RunLedgerEntity> findByRequestId(String requestId);

    /** 根据幂等键查询，避免重复创建 run。 */
    Optional<RunLedgerEntity> findByIdempotencyKey(String idempotencyKey);

    /**
     * 查询某个会话下的全部执行列表（含被替代 Run）。
     * 管理/审计或显式历史视图使用；默认会话与模型上下文必须改用
     * {@link #findActiveBySessionId(String, Integer)}。
     */
    default List<RunLedgerEntity> findBySessionId(String sessionId, Integer limit) {
        return findBySessionId(sessionId, null, null, limit);
    }

    /**
     * 按开始时间倒序 + Run 标识倒序的键集分页（含被替代 Run）。
     * 游标为空表示第一页；否则只返回严格位于该游标之后的 Run。
     */
    List<RunLedgerEntity> findBySessionId(String sessionId, Instant cursorStartedAt, String cursorRunId, Integer limit);

    /** 默认视图：只返回未被替代（superseded_at IS NULL）的 Run。 */
    default List<RunLedgerEntity> findActiveBySessionId(String sessionId, Integer limit) {
        return findActiveBySessionId(sessionId, null, null, limit);
    }

    /** 默认视图的键集分页；过滤条件与 SQL 一致：superseded_at IS NULL。 */
    List<RunLedgerEntity> findActiveBySessionId(String sessionId, Instant cursorStartedAt, String cursorRunId,
                                                Integer limit);

    /** 显式历史/审计视图：包含被替代 Run。默认实现复用全量查询。 */
    default List<RunLedgerEntity> findBySessionIdIncludingSuperseded(String sessionId, Integer limit) {
        return findBySessionId(sessionId, limit);
    }

    /** 显式历史/审计视图的键集分页：包含被替代 Run。 */
    default List<RunLedgerEntity> findBySessionIdIncludingSuperseded(String sessionId, Instant cursorStartedAt,
                                                                     String cursorRunId, Integer limit) {
        return findBySessionId(sessionId, cursorStartedAt, cursorRunId, limit);
    }

    /**
     * 按 sessionId 从 run 账本事实重算默认视图统计快照。
     * 被替代 Run 不计入会话可见统计；审计总量请直接查询含被替代列表。
     */
    default RunLedgerStats countBySessionId(String sessionId) {
        return RunLedgerStats.fromRuns(findActiveBySessionId(sessionId, Integer.MAX_VALUE));
    }

    /** 查询某条 trace 下的执行列表。 */
    List<RunLedgerEntity> findByTraceId(String traceId, Integer limit);
}
