package com.flocier.test.auth.support;

import com.flocier.domain.user.adapter.repository.IUserAuthSessionRepository;
import com.flocier.domain.user.model.entity.UserAuthSession;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;

/** 刷新会话测试替身：以当前摘要为唯一键，条件轮换与真实实现语义一致。 */
public class InMemoryUserAuthSessionRepository implements IUserAuthSessionRepository {

    private final Map<String, UserAuthSession> sessions = new LinkedHashMap<>();

    @Override
    public void insert(UserAuthSession session) {
        sessions.put(session.getSessionId(), session);
    }

    @Override
    public Optional<UserAuthSession> findByRefreshTokenHash(String refreshTokenHash) {
        return sessions.values().stream()
                .filter(session -> session.getRefreshTokenHash().equals(refreshTokenHash))
                .findFirst();
    }

    @Override
    public Optional<UserAuthSession> findByPreviousRefreshTokenHash(String previousRefreshTokenHash) {
        return sessions.values().stream()
                .filter(session -> previousRefreshTokenHash.equals(session.getPreviousRefreshTokenHash()))
                .findFirst();
    }

    @Override
    public Optional<UserAuthSession> findBySessionId(String sessionId) {
        return Optional.ofNullable(sessions.get(sessionId));
    }

    @Override
    public void update(UserAuthSession session) {
        sessions.put(session.getSessionId(), session);
    }

    @Override
    public boolean rotate(String sessionId, String currentRefreshTokenHash, String newRefreshTokenHash,
                          Instant lastSeenAt, Instant expiresAt) {
        UserAuthSession session = sessions.get(sessionId);
        if (session == null || !session.getRefreshTokenHash().equals(currentRefreshTokenHash)
                || session.isRevoked() || session.isExpired(lastSeenAt)) {
            return false;
        }
        session.setPreviousRefreshTokenHash(session.getRefreshTokenHash());
        session.setRefreshTokenHash(newRefreshTokenHash);
        session.setLastSeenAt(lastSeenAt);
        session.setExpiresAt(expiresAt);
        return true;
    }

    @Override
    public int revokeBySessionId(String sessionId, Instant revokedAt) {
        UserAuthSession session = sessions.get(sessionId);
        if (session == null || session.isRevoked()) {
            return 0;
        }
        session.revoke(revokedAt);
        return 1;
    }

    @Override
    public int revokeByRefreshTokenHash(String refreshTokenHash, Instant revokedAt) {
        return (int) sessions.values().stream()
                .filter(session -> session.getRefreshTokenHash().equals(refreshTokenHash))
                .filter(session -> !session.isRevoked())
                .peek(session -> session.revoke(revokedAt))
                .count();
    }

    @Override
    public int revokeAllByUserId(String userId, Instant revokedAt, String exceptSessionId) {
        int count = 0;
        for (UserAuthSession session : sessions.values()) {
            if (userId.equals(session.getUserId()) && !session.isRevoked()
                    && !session.getSessionId().equals(exceptSessionId)) {
                session.revoke(revokedAt);
                count++;
            }
        }
        return count;
    }

    public long countActive(String userId) {
        return sessions.values().stream()
                .filter(session -> userId.equals(session.getUserId()))
                .filter(session -> !session.isRevoked())
                .count();
    }

    public Optional<UserAuthSession> findByRawHash(String rawToken, java.util.function.Function<String, String> hasher) {
        return findByRefreshTokenHash(hasher.apply(rawToken));
    }
}
