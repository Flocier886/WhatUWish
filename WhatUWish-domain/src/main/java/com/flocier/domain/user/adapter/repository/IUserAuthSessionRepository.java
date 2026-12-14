package com.flocier.domain.user.adapter.repository;

import com.flocier.domain.user.model.entity.UserAuthSession;

import java.time.Instant;
import java.util.Optional;

/** 刷新会话仓储。查询只按摘要或会话 ID，不保存、不返回令牌明文。 */
public interface IUserAuthSessionRepository {

    void insert(UserAuthSession session);

    Optional<UserAuthSession> findByRefreshTokenHash(String refreshTokenHash);

    /**
     * 按上一代刷新令牌摘要查询会话，用于检测旧令牌被顺序重放。
     * 未轮换或已轮换多代的历史令牌不会命中。
     */
    Optional<UserAuthSession> findByPreviousRefreshTokenHash(String previousRefreshTokenHash);

    Optional<UserAuthSession> findBySessionId(String sessionId);

    void update(UserAuthSession session);

    /**
     * 条件轮换：只有当前摘要仍匹配时才更新为新摘要与新的过期时间。
     * 并发刷新或重放旧令牌时返回 false，调用方拒绝本次刷新。
     */
    boolean rotate(String sessionId, String currentRefreshTokenHash, String newRefreshTokenHash,
                   Instant lastSeenAt, Instant expiresAt);

    /** 吊销单个会话；已吊销的会话保持不变。 */
    int revokeBySessionId(String sessionId, Instant revokedAt);

    /** 按刷新令牌摘要吊销，用于登出。 */
    int revokeByRefreshTokenHash(String refreshTokenHash, Instant revokedAt);

    /**
     * 吊销用户全部会话。
     *
     * @param exceptSessionId 需要保留的当前会话，可为 null
     */
    int revokeAllByUserId(String userId, Instant revokedAt, String exceptSessionId);
}
