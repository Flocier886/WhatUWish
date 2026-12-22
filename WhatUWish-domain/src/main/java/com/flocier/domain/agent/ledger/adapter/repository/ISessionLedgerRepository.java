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
     * 读取会话内 SSE 事件高水位；会话不存在或列尚未迁移时返回 0。
     */
    long findEventSeq(String sessionId);

    /**
     * 以 GREATEST 语义回写会话内 SSE 高水位；不得回退已有值。
     */
    void bumpEventSeq(String sessionId, long eventSeq);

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

    /**
     * 会话生命周期查询：只读取已迁移库中的 pinned/archived/deleted_at。
     * 默认实现回退到旧查询，保证开关关闭时行为不变。
     */
    default Optional<SessionLedgerEntity> findLifecycleBySessionId(String sessionId) {
        return findBySessionId(sessionId);
    }

    /**
     * 事务内按 sessionId 锁定读取生命周期字段（MySQL SELECT ... FOR UPDATE）。
     * 仅用于 update/delete 的读改写串行化；非事务调用不会获得跨语句锁。
     */
    default Optional<SessionLedgerEntity> findLifecycleBySessionIdForUpdate(String sessionId) {
        return findLifecycleBySessionId(sessionId);
    }

    /**
     * 生命周期开启后的会话列表：过滤软删除、按归档过滤，支持标题/最近问题搜索，
     * 排序 pinned DESC, last_active_at DESC, session_id DESC。
     * 默认实现忽略搜索/归档/置顶，仅供未迁移的适配器兜底。
     */
    default List<SessionLedgerEntity> findSessionsByUser(String userId, String query, boolean archived,
                                                         Instant cursorActiveAt, Boolean cursorPinned,
                                                         String cursorSessionId, Integer limit) {
        return findRecentActiveSessionsByUser(userId, cursorActiveAt, cursorSessionId, limit);
    }

    /** 生命周期开启后的空归属历史列表；过滤规则与用户会话一致。 */
    default List<SessionLedgerEntity> findLegacySessions(String query, boolean archived, Instant cursorActiveAt,
                                                         Boolean cursorPinned, String cursorSessionId, Integer limit) {
        return findLegacySessions(cursorActiveAt, cursorSessionId, limit);
    }

    /**
     * 只更新生命周期字段，避免旧的全字段 UPDATE 在迁移前引用新列。
     * 默认实现走旧 update，保证开关关闭时的适配器仍可工作。
     */
    default void updateLifecycle(SessionLedgerEntity entity) {
        update(entity);
    }
}
