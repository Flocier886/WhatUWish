package com.flocier.application.agent.auth;

import com.flocier.domain.user.adapter.repository.IUserAuthSessionRepository;
import com.flocier.domain.user.model.entity.UserAuthSession;
import com.flocier.types.auth.config.AuthProperties;
import com.flocier.types.auth.exception.AuthenticationException;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.UUID;

/**
 * 刷新令牌：32 字节随机值，服务端只保存 SHA-256 摘要；每次刷新条件轮换，
 * 旧令牌立即失效。滑动 30 天，绝对上限 365 天。
 */
@Service
public class RefreshTokenService {

    public static final int TOKEN_BYTES = 32;

    private final IUserAuthSessionRepository sessionRepository;
    private final AuthProperties authProperties;
    private final SecureRandom secureRandom = new SecureRandom();

    public RefreshTokenService(IUserAuthSessionRepository sessionRepository, AuthProperties authProperties) {
        this.sessionRepository = sessionRepository;
        this.authProperties = authProperties;
    }

    public IssuedRefreshToken createSession(String userId, String deviceName, String ip, String userAgent,
                                            Instant now) {
        String rawToken = generateToken();
        Instant absoluteExpiresAt = now.plus(Duration.ofDays(authProperties.getRefresh().getAbsoluteDays()));
        Instant expiresAt = clamp(now, absoluteExpiresAt);
        UserAuthSession session = UserAuthSession.builder()
                .sessionId(UUID.randomUUID().toString())
                .userId(userId)
                .refreshTokenHash(hash(rawToken))
                .deviceName(deviceName)
                .ip(ip)
                .userAgent(userAgent)
                .expiresAt(expiresAt)
                .absoluteExpiresAt(absoluteExpiresAt)
                .createdAt(now)
                .lastSeenAt(now)
                .build();
        sessionRepository.insert(session);
        return new IssuedRefreshToken(rawToken, session);
    }

    public IssuedRefreshToken rotate(String rawToken, Instant now) {
        if (!StringUtils.hasText(rawToken)) {
            throw new AuthenticationException("REFRESH_TOKEN_MISSING", "缺少刷新令牌");
        }
        String currentHash = hash(rawToken);
        UserAuthSession session = sessionRepository.findByRefreshTokenHash(currentHash)
                .orElseThrow(() -> new AuthenticationException("REFRESH_TOKEN_INVALID", "刷新令牌无效"));
        if (session.isRevoked()) {
            throw new AuthenticationException("SESSION_REVOKED", "刷新会话已失效");
        }
        if (session.isExpired(now)) {
            throw new AuthenticationException("SESSION_EXPIRED", "刷新会话已过期");
        }

        String nextRawToken = generateToken();
        String nextHash = hash(nextRawToken);
        Instant nextExpiresAt = clamp(now, session.getAbsoluteExpiresAt());
        boolean rotated = sessionRepository.rotate(
                session.getSessionId(), currentHash, nextHash, now, nextExpiresAt);
        if (!rotated) {
            throw new AuthenticationException("REFRESH_TOKEN_REUSED", "刷新令牌已被使用，请重新登录");
        }

        session.setRefreshTokenHash(nextHash);
        session.setLastSeenAt(now);
        session.setExpiresAt(nextExpiresAt);
        return new IssuedRefreshToken(nextRawToken, session);
    }

    public void revoke(String rawToken, Instant now) {
        if (StringUtils.hasText(rawToken)) {
            sessionRepository.revokeByRefreshTokenHash(hash(rawToken), now);
        }
    }

    public void revokeSession(String sessionId, Instant now) {
        if (StringUtils.hasText(sessionId)) {
            sessionRepository.revokeBySessionId(sessionId, now);
        }
    }

    public int revokeAll(String userId, Instant now, String exceptSessionId) {
        return sessionRepository.revokeAllByUserId(userId, now, exceptSessionId);
    }

    public String hash(String rawToken) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(digest.digest(rawToken.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 不可用", e);
        }
    }

    private Instant clamp(Instant now, Instant absoluteExpiresAt) {
        Instant candidate = now.plus(Duration.ofDays(authProperties.getRefresh().getSlidingDays()));
        return candidate.isAfter(absoluteExpiresAt) ? absoluteExpiresAt : candidate;
    }

    private String generateToken() {
        byte[] bytes = new byte[TOKEN_BYTES];
        secureRandom.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    /** 新签发的刷新令牌明文与对应会话；明文只交给 Cookie，不落库。 */
    public record IssuedRefreshToken(String rawToken, UserAuthSession session) { }
}
