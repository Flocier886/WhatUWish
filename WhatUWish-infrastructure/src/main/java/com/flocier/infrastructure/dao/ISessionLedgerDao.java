package com.flocier.infrastructure.dao;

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
}
