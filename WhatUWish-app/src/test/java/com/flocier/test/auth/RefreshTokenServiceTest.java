package com.flocier.test.auth;

import com.flocier.application.agent.auth.RefreshTokenService;
import com.flocier.domain.user.adapter.repository.IUserAuthSessionRepository;
import com.flocier.domain.user.model.entity.UserAuthSession;
import com.flocier.types.auth.config.AuthProperties;
import com.flocier.types.auth.exception.AuthenticationException;
import org.junit.Assert;
import org.junit.Test;

import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;

public class RefreshTokenServiceTest {

    private static final Instant NOW = Instant.now();

    private final InMemorySessionRepository repository = new InMemorySessionRepository();
    private final RefreshTokenService service = new RefreshTokenService(repository, new AuthProperties());

    @Test
    public void shouldCreateOpaqueTokenAndStoreOnlyDigest() {
        RefreshTokenService.IssuedRefreshToken issued =
                service.createSession("user-a", "chrome", "127.0.0.1", "UA", NOW);

        Assert.assertEquals(43, issued.rawToken().length());
        Assert.assertEquals(64, issued.session().getRefreshTokenHash().length());
        Assert.assertNotEquals(issued.rawToken(), issued.session().getRefreshTokenHash());
        Assert.assertEquals(NOW.plus(Duration.ofDays(30)), issued.session().getExpiresAt());
        Assert.assertEquals(NOW.plus(Duration.ofDays(365)), issued.session().getAbsoluteExpiresAt());
        Assert.assertTrue(repository.findByRefreshTokenHash(service.hash(issued.rawToken())).isPresent());
        Assert.assertFalse(repository.containsRawToken(issued.rawToken()));
    }

    @Test
    public void shouldRotateAndInvalidateOldToken() {
        RefreshTokenService.IssuedRefreshToken first = service.createSession("user-a", null, null, null, NOW);
        Instant rotatedAt = NOW.plus(Duration.ofDays(5));

        RefreshTokenService.IssuedRefreshToken second = service.rotate(first.rawToken(), rotatedAt);

        Assert.assertNotEquals(first.rawToken(), second.rawToken());
        Assert.assertFalse(repository.findByRefreshTokenHash(service.hash(first.rawToken())).isPresent());
        Assert.assertTrue(repository.findByRefreshTokenHash(service.hash(second.rawToken())).isPresent());
        Assert.assertEquals(rotatedAt.plus(Duration.ofDays(30)), second.session().getExpiresAt());
        Assert.assertEquals(NOW.plus(Duration.ofDays(365)), second.session().getAbsoluteExpiresAt());

        AuthenticationException replay = Assert.assertThrows(AuthenticationException.class,
                () -> service.rotate(first.rawToken(), rotatedAt.plusSeconds(1)));
        Assert.assertEquals("REFRESH_TOKEN_INVALID", replay.getCode());
    }

    @Test
    public void shouldRejectRevokedSession() {
        RefreshTokenService.IssuedRefreshToken issued = service.createSession("user-a", null, null, null, NOW);
        service.revoke(issued.rawToken(), NOW.plusSeconds(10));

        AuthenticationException error = Assert.assertThrows(AuthenticationException.class,
                () -> service.rotate(issued.rawToken(), NOW.plusSeconds(20)));
        Assert.assertEquals("SESSION_REVOKED", error.getCode());
    }

    @Test
    public void shouldClampRotationToAbsoluteLifetime() {
        Instant absolute = NOW.plus(Duration.ofDays(5));
        String raw = "seed-token";
        repository.insert(UserAuthSession.builder()
                .sessionId("session-absolute")
                .userId("user-a")
                .refreshTokenHash(service.hash(raw))
                .createdAt(NOW.minus(Duration.ofDays(360)))
                .lastSeenAt(NOW.minus(Duration.ofDays(360)))
                .expiresAt(NOW.plus(Duration.ofDays(1)))
                .absoluteExpiresAt(absolute)
                .build());

        RefreshTokenService.IssuedRefreshToken rotated = service.rotate(raw, NOW);

        Assert.assertEquals(absolute, rotated.session().getExpiresAt());
        Assert.assertFalse(repository.findBySessionId("session-absolute").orElseThrow().isActive(absolute));
    }

    @Test
    public void shouldRevokeAllExceptCurrentSession() {
        RefreshTokenService.IssuedRefreshToken current = service.createSession("user-a", null, null, null, NOW);
        RefreshTokenService.IssuedRefreshToken other = service.createSession("user-a", null, null, null, NOW);
        RefreshTokenService.IssuedRefreshToken otherUser = service.createSession("user-b", null, null, null, NOW);

        int revoked = service.revokeAll("user-a", NOW.plusSeconds(60), current.session().getSessionId());

        Assert.assertEquals(1, revoked);
        Assert.assertFalse(repository.findBySessionId(current.session().getSessionId()).orElseThrow().isRevoked());
        // 当前会话保留；其他用户不受影响。
        UserAuthSession currentAfter = repository.findBySessionId(current.session().getSessionId()).orElseThrow();
        Assert.assertTrue(currentAfter.isActive(NOW.plusSeconds(61)));
        Assert.assertTrue(repository.findBySessionId(otherUser.session().getSessionId()).orElseThrow().isActive(NOW.plusSeconds(61)));
        Assert.assertTrue(repository.findBySessionId(other.session().getSessionId()).orElseThrow().isRevoked());
    }

    /** 测试替身：以摘要为索引、以会话 ID 定位记录。 */
    private static class InMemorySessionRepository implements IUserAuthSessionRepository {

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
                    || session.isRevoked()) {
                return false;
            }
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

        boolean containsRawToken(String rawToken) {
            return sessions.values().stream().anyMatch(session -> rawToken.equals(session.getRefreshTokenHash()));
        }
    }
}
