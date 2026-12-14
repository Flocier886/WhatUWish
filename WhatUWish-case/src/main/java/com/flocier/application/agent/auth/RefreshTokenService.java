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
    private final RefreshTokenRevocationService revocationService;
    private final SecureRandom secureRandom = new SecureRandom();

    public RefreshTokenService(IUserAuthSessionRepository sessionRepository, AuthProperties authProperties,
                               RefreshTokenRevocationService revocationService) {
        this.sessionRepository = sessionRepository;
        this.authProperties = authProperties;
        this.revocationService = revocationService;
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
        UserAuthSession current = sessionRepository.findByRefreshTokenHash(currentHash).orElse(null);
        if (current != null) {
            return rotateCurrent(current, currentHash, now);
        }
        // 当前摘要未命中时再查上一代摘要：命中说明旧令牌被顺序重放（例如攻击者先用
        // 被盗令牌轮换成功、合法用户随后拿旧令牌刷新）。按 sessionId 在独立事务中
        // 吊销整条会话链，再返回 401，使攻击者手中的新令牌立即失效。
        UserAuthSession previous = sessionRepository.findByPreviousRefreshTokenHash(currentHash).orElse(null);
        if (previous != null) {
            // 已吊销/过期仍沿用既有分支，不把状态错误伪装成重放。
            if (previous.isRevoked()) {
                throw new AuthenticationException("SESSION_REVOKED", "刷新会话已失效");
            }
            if (previous.isExpired(now)) {
                throw new AuthenticationException("SESSION_EXPIRED", "刷新会话已过期");
            }
            revocationService.revokeSession(previous.getSessionId(), now);
            throw new AuthenticationException("REFRESH_TOKEN_REUSED", "刷新令牌已被使用，请重新登录");
        }
        throw new AuthenticationException("REFRESH_TOKEN_INVALID", "刷新令牌无效");
    }

    private IssuedRefreshToken rotateCurrent(UserAuthSession session, String currentHash, Instant now) {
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
            // 条件轮换失败说明旧令牌已被并发请求使用。只吊销该 sessionId 的会话链，
            // 独立事务提交后再抛 401，避免调用方事务回滚把吊销一起撤销。
            revocationService.revokeSession(session.getSessionId(), now);
            throw new AuthenticationException("REFRESH_TOKEN_REUSED", "刷新令牌已被使用，请重新登录");
        }

        session.setPreviousRefreshTokenHash(currentHash);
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

    /**
     * 在独立事务中吊销单个会话。调用方随后的异常（例如 {@code SESSION_REVOKED}）
     * 回滚外层事务时，吊销仍然保留。
     */
    public int revokeSessionInNewTransaction(String sessionId, Instant now) {
        return revocationService.revokeSession(sessionId, now);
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
