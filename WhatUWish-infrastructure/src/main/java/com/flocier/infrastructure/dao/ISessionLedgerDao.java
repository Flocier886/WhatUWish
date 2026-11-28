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
}
