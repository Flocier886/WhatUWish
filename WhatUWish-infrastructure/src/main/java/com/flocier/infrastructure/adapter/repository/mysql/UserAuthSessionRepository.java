package com.flocier.infrastructure.adapter.repository.mysql;

import com.flocier.domain.user.adapter.repository.IUserAuthSessionRepository;
import com.flocier.domain.user.model.entity.UserAuthSession;
import com.flocier.infrastructure.dao.IUserAuthSessionDao;
import com.flocier.infrastructure.dao.po.UserAuthSessionPO;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Repository;

import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.Optional;

/** MySQL 刷新会话仓储；明文令牌不在此层出现，只处理摘要。 */
@Repository
@RequiredArgsConstructor
public class UserAuthSessionRepository implements IUserAuthSessionRepository {

    private final IUserAuthSessionDao dao;

    @Override
    public void insert(UserAuthSession session) {
        if (dao.insert(toPo(session)) != 1) {
            throw new IllegalStateException("刷新会话创建失败");
        }
    }

    @Override
    public Optional<UserAuthSession> findByRefreshTokenHash(String refreshTokenHash) {
        return Optional.ofNullable(dao.selectByRefreshTokenHash(refreshTokenHash)).map(this::toDomain);
    }

    @Override
    public Optional<UserAuthSession> findByPreviousRefreshTokenHash(String previousRefreshTokenHash) {
        return Optional.ofNullable(dao.selectByPreviousRefreshTokenHash(previousRefreshTokenHash))
                .map(this::toDomain);
    }

    @Override
    public Optional<UserAuthSession> findBySessionId(String sessionId) {
        return Optional.ofNullable(dao.selectBySessionId(sessionId)).map(this::toDomain);
    }

    @Override
    public void update(UserAuthSession session) {
        dao.update(toPo(session));
    }

    @Override
    public boolean rotate(String sessionId, String currentRefreshTokenHash, String newRefreshTokenHash,
                          Instant lastSeenAt, Instant expiresAt) {
        return dao.rotate(sessionId, currentRefreshTokenHash, newRefreshTokenHash,
                toLocal(lastSeenAt), toLocal(expiresAt)) == 1;
    }

    @Override
    public int revokeBySessionId(String sessionId, Instant revokedAt) {
        return dao.revokeBySessionId(sessionId, toLocal(revokedAt));
    }

    @Override
    public int revokeByRefreshTokenHash(String refreshTokenHash, Instant revokedAt) {
        return dao.revokeByRefreshTokenHash(refreshTokenHash, toLocal(revokedAt));
    }

    @Override
    public int revokeAllByUserId(String userId, Instant revokedAt, String exceptSessionId) {
        return dao.revokeAllByUserId(userId, toLocal(revokedAt), exceptSessionId);
    }

    private UserAuthSession toDomain(UserAuthSessionPO po) {
        return UserAuthSession.builder()
                .sessionId(po.getSessionId())
                .userId(po.getUserId())
                .refreshTokenHash(po.getRefreshTokenHash())
                .previousRefreshTokenHash(po.getPreviousRefreshTokenHash())
                .deviceName(po.getDeviceName())
                .ip(po.getIp())
                .userAgent(po.getUserAgent())
                .expiresAt(toInstant(po.getExpiresAt()))
                .absoluteExpiresAt(toInstant(po.getAbsoluteExpiresAt()))
                .createdAt(toInstant(po.getCreatedAt()))
                .lastSeenAt(toInstant(po.getLastSeenAt()))
                .revokedAt(toInstant(po.getRevokedAt()))
                .build();
    }

    private UserAuthSessionPO toPo(UserAuthSession session) {
        UserAuthSessionPO po = new UserAuthSessionPO();
        po.setSessionId(session.getSessionId());
        po.setUserId(session.getUserId());
        po.setRefreshTokenHash(session.getRefreshTokenHash());
        po.setPreviousRefreshTokenHash(session.getPreviousRefreshTokenHash());
        po.setDeviceName(session.getDeviceName());
        po.setIp(session.getIp());
        po.setUserAgent(session.getUserAgent());
        po.setExpiresAt(toLocal(session.getExpiresAt()));
        po.setAbsoluteExpiresAt(toLocal(session.getAbsoluteExpiresAt()));
        po.setCreatedAt(toLocal(session.getCreatedAt()));
        po.setLastSeenAt(toLocal(session.getLastSeenAt()));
        po.setRevokedAt(toLocal(session.getRevokedAt()));
        return po;
    }

    private LocalDateTime toLocal(Instant instant) {
        return instant == null ? null : LocalDateTime.ofInstant(instant, ZoneId.systemDefault());
    }

    private Instant toInstant(LocalDateTime time) {
        return time == null ? null : time.atZone(ZoneId.systemDefault()).toInstant();
    }
}
