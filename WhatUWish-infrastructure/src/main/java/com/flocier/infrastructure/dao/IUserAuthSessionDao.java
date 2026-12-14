package com.flocier.infrastructure.dao;

import com.flocier.infrastructure.dao.po.UserAuthSessionPO;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

import java.time.LocalDateTime;

/** user_auth_session 表操作；轮换使用条件更新，避免并发刷新重复成功。 */
@Mapper
public interface IUserAuthSessionDao {

    int insert(UserAuthSessionPO session);

    UserAuthSessionPO selectByRefreshTokenHash(String refreshTokenHash);

    UserAuthSessionPO selectByPreviousRefreshTokenHash(String previousRefreshTokenHash);

    UserAuthSessionPO selectBySessionId(String sessionId);

    int update(UserAuthSessionPO session);

    int rotate(@Param("sessionId") String sessionId,
               @Param("currentRefreshTokenHash") String currentRefreshTokenHash,
               @Param("newRefreshTokenHash") String newRefreshTokenHash,
               @Param("lastSeenAt") LocalDateTime lastSeenAt,
               @Param("expiresAt") LocalDateTime expiresAt);

    int revokeBySessionId(@Param("sessionId") String sessionId, @Param("revokedAt") LocalDateTime revokedAt);

    int revokeByRefreshTokenHash(@Param("refreshTokenHash") String refreshTokenHash,
                                 @Param("revokedAt") LocalDateTime revokedAt);

    int revokeAllByUserId(@Param("userId") String userId,
                          @Param("revokedAt") LocalDateTime revokedAt,
                          @Param("exceptSessionId") String exceptSessionId);
}
