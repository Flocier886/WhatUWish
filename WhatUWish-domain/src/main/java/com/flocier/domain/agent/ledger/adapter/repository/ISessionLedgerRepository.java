package com.flocier.domain.agent.ledger.adapter.repository;

import com.flocier.domain.agent.ledger.model.entity.SessionLedgerEntity;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

/**
 * Session 账本仓储接口。
 * Session 账本描述的是一个可持续会话容器，不等同于单次 run。
 */
public interface ISessionLedgerRepository {

    /**
     * 新增一条 session 账本记录。
     */
    void save(SessionLedgerEntity entity);

    /**
     * 按 sessionId 更新已有 session 账本记录。
     */
    void update(SessionLedgerEntity entity);

    /**
     * 根据 sessionId 查询会话账本头信息。
     */
    Optional<SessionLedgerEntity> findBySessionId(String sessionId);

    /**
     * 根据幂等键查询，避免重复创建 session。
     */
    Optional<SessionLedgerEntity> findByIdempotencyKey(String idempotencyKey);

    /**
     * 查询最近活跃的 session 列表。
     */
    List<SessionLedgerEntity> findRecentActiveSessions(Integer limit);

    /** 查询指定用户最近活跃的 session 列表；不包含归属为空的历史数据。 */
    default List<SessionLedgerEntity> findRecentActiveSessionsByUser(String userId, Integer limit) {
        return findRecentActiveSessionsByUser(userId, null, null, limit);
    }

    /**
     * 按最近活跃时间倒序 + 会话标识倒序的键集分页。
     * 游标为空表示第一页；否则只返回严格位于该游标之后的会话。
     */
    List<SessionLedgerEntity> findRecentActiveSessionsByUser(String userId, Instant cursorActiveAt,
                                                             String cursorSessionId, Integer limit);

    /** 查询归属为空的历史 session；仅管理员可见。 */
    default List<SessionLedgerEntity> findLegacySessions(Integer limit) {
        return findLegacySessions(null, null, limit);
    }

    /** 空归属历史 session 的键集分页；游标语义与用户会话一致。 */
    List<SessionLedgerEntity> findLegacySessions(Instant cursorActiveAt, String cursorSessionId, Integer limit);
}
