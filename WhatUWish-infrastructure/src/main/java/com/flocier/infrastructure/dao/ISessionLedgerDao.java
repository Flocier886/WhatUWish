package com.flocier.infrastructure.dao;

import com.flocier.infrastructure.dao.po.SessionAggregatePO;
import com.flocier.infrastructure.dao.po.SessionLedgerPO;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

import java.time.LocalDateTime;
import java.util.List;

@Mapper
public interface ISessionLedgerDao {
    int insert(SessionLedgerPO po);
    int updateBySessionId(SessionLedgerPO po);
    SessionLedgerPO queryBySessionId(String sessionId);
    SessionLedgerPO queryByIdempotencyKey(String idempotencyKey);

    /** 读取会话 SSE 高水位；未迁移列或不存在时返回 null。 */
    Long queryEventSeq(String sessionId);

    /** GREATEST 回写会话 SSE 高水位，已存在的更大值不会被覆盖。 */
    int bumpEventSeq(@Param("sessionId") String sessionId, @Param("eventSeq") long eventSeq);
    List<SessionLedgerPO> queryRecentActiveSessions(Integer limit);
    List<SessionLedgerPO> queryRecentActiveSessionsByUser(@Param("userId") String userId,
                                                          @Param("cursorActiveAt") LocalDateTime cursorActiveAt,
                                                          @Param("cursorSessionId") String cursorSessionId,
                                                          @Param("limit") Integer limit);
    List<SessionLedgerPO> queryLegacySessions(@Param("cursorActiveAt") LocalDateTime cursorActiveAt,
                                              @Param("cursorSessionId") String cursorSessionId,
                                              @Param("limit") Integer limit);

    /** 生命周期查询；仅 session.lifecycle.enabled=true 且迁移 SQL 已执行后调用。 */
    SessionLedgerPO queryBySessionIdWithLifecycle(String sessionId);

    /** 生命周期锁定查询（SELECT ... FOR UPDATE）；必须在事务内调用以串行化读改写。 */
    SessionLedgerPO queryBySessionIdWithLifecycleForUpdate(String sessionId);

    List<SessionLedgerPO> querySessionsV2ByUser(@Param("userId") String userId,
                                                @Param("q") String q,
                                                @Param("archived") boolean archived,
                                                @Param("cursorActiveAt") LocalDateTime cursorActiveAt,
                                                @Param("cursorPinned") Boolean cursorPinned,
                                                @Param("cursorSessionId") String cursorSessionId,
                                                @Param("limit") Integer limit);

    List<SessionLedgerPO> queryLegacySessionsV2(@Param("q") String q,
                                                @Param("archived") boolean archived,
                                                @Param("cursorActiveAt") LocalDateTime cursorActiveAt,
                                                @Param("cursorPinned") Boolean cursorPinned,
                                                @Param("cursorSessionId") String cursorSessionId,
                                                @Param("limit") Integer limit);

    /** 只更新生命周期字段；不触碰 last_active_at 与 run 统计。 */
    int updateLifecycleBySessionId(SessionLedgerPO po);

    /** 启动对账：扫描 session 聚合与 run_ledger 事实不一致的会话。 */
    List<SessionAggregatePO> querySessionsWithAggregateMismatch(@Param("afterId") Long afterId,
                                                               @Param("limit") Integer limit);

    /** 启动对账：以 run_ledger 为准重算单会话聚合。 */
    SessionAggregatePO querySessionRunAggregate(@Param("sessionId") String sessionId);

    /** 启动对账：仅当值与目标不同才更新，返回 0 表示幂等。ARCHIVED 状态不覆盖。 */
    int updateSessionRunAggregate(@Param("sessionId") String sessionId,
                                  @Param("runCount") Integer runCount,
                                  @Param("finishedRunCount") Integer finishedRunCount,
                                  @Param("failedRunCount") Integer failedRunCount,
                                  @Param("status") String status,
                                  @Param("updateTime") LocalDateTime updateTime);
}
