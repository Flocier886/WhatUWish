package com.flocier.test.auth;

import com.flocier.application.agent.auth.RefreshTokenRevocationService;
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
    private final RefreshTokenService service = new RefreshTokenService(repository, new AuthProperties(),
            new RefreshTokenRevocationService(repository));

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
        Assert.assertEquals("上一代摘要必须被保留用于重放检测",
                service.hash(first.rawToken()), second.session().getPreviousRefreshTokenHash());

        // 顺序重放上一代令牌：401 REUSED，并按 sessionId 吊销整条会话链。
        AuthenticationException replay = Assert.assertThrows(AuthenticationException.class,
                () -> service.rotate(first.rawToken(), rotatedAt.plusSeconds(1)));
        Assert.assertEquals("REFRESH_TOKEN_REUSED", replay.getCode());
        Assert.assertTrue(repository.findBySessionId(first.session().getSessionId())
                .orElseThrow().isRevoked());
        // 新令牌所在会话已吊销，再刷新只能得到 SESSION_REVOKED。
        Assert.assertEquals("SESSION_REVOKED", Assert.assertThrows(AuthenticationException.class,
                () -> service.rotate(second.rawToken(), rotatedAt.plusSeconds(2))).getCode());
    }

    @Test
    public void shouldRevokeChainWhenPreviousTokenIsReplayed() {
        RefreshTokenService.IssuedRefreshToken first =
                service.createSession("user-a", null, null, null, NOW);
        RefreshTokenService.IssuedRefreshToken second = service.rotate(first.rawToken(), NOW.plusSeconds(1));
        Assert.assertEquals("正常轮换不吊销会话", 0, repository.revokeBySessionIdCalls);
        Assert.assertFalse(repository.findBySessionId(first.session().getSessionId())
                .orElseThrow().isRevoked());

        AuthenticationException replay = Assert.assertThrows(AuthenticationException.class,
                () -> service.rotate(first.rawToken(), NOW.plusSeconds(2)));

        Assert.assertEquals("REFRESH_TOKEN_REUSED", replay.getCode());
        Assert.assertTrue("上一代重放必须吊销该会话", repository.findBySessionId(first.session().getSessionId())
                .orElseThrow().isRevoked());
        Assert.assertEquals("吊销走按 sessionId 的独立入口，不触达其他会话", 1, repository.revokeBySessionIdCalls);
        Assert.assertEquals("SESSION_REVOKED", Assert.assertThrows(AuthenticationException.class,
                () -> service.rotate(second.rawToken(), NOW.plusSeconds(3))).getCode());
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

    @Test
    public void shouldRevokeSessionChainWhenConditionalRotationFails() {
        RefreshTokenService.IssuedRefreshToken first =
                service.createSession("user-a", null, null, null, NOW);
        String sessionId = first.session().getSessionId();
        // 模拟并发：另一个请求先完成轮换，本请求的条件更新返回 0。
        repository.failNextRotate = true;

        AuthenticationException error = Assert.assertThrows(AuthenticationException.class,
                () -> service.rotate(first.rawToken(), NOW.plusSeconds(1)));

        Assert.assertEquals("REFRESH_TOKEN_REUSED", error.getCode());
        UserAuthSession revoked = repository.findBySessionId(sessionId).orElseThrow();
        Assert.assertTrue("重放后该会话必须已吊销", revoked.isRevoked());
        Assert.assertEquals("吊销走按 sessionId 的单会话入口", 1, repository.revokeBySessionIdCalls);
    }

    @Test
    public void shouldRejectWinnersNextTokenAfterReplayRevocation() {
        RefreshTokenService.IssuedRefreshToken first =
                service.createSession("user-a", null, null, null, NOW);
        String sessionId = first.session().getSessionId();
        repository.failNextRotate = true;
        Assert.assertEquals("REFRESH_TOKEN_REUSED", Assert.assertThrows(AuthenticationException.class,
                () -> service.rotate(first.rawToken(), NOW.plusSeconds(1))).getCode());

        // 并发成功方已把会话摘要更新为新令牌；吊销按 sessionId 生效，新令牌同样失效。
        String winnerNextToken = "winner-next-token";
        repository.findBySessionId(sessionId).orElseThrow()
                .setRefreshTokenHash(service.hash(winnerNextToken));

        AuthenticationException error = Assert.assertThrows(AuthenticationException.class,
                () -> service.rotate(winnerNextToken, NOW.plusSeconds(2)));
        Assert.assertEquals("SESSION_REVOKED", error.getCode());
    }

    @Test
    public void shouldNotRevokeOtherSessionsOrUsersOnReplay() {
        RefreshTokenService.IssuedRefreshToken first =
                service.createSession("user-a", null, null, null, NOW);
        RefreshTokenService.IssuedRefreshToken sameUserOtherDevice =
                service.createSession("user-a", null, null, null, NOW);
        RefreshTokenService.IssuedRefreshToken otherUser =
                service.createSession("user-b", null, null, null, NOW);
        repository.failNextRotate = true;

        Assert.assertEquals("REFRESH_TOKEN_REUSED", Assert.assertThrows(AuthenticationException.class,
                () -> service.rotate(first.rawToken(), NOW.plusSeconds(1))).getCode());

        Assert.assertTrue(repository.findBySessionId(first.session().getSessionId()).orElseThrow().isRevoked());
        Assert.assertFalse(repository.findBySessionId(sameUserOtherDevice.session().getSessionId())
                .orElseThrow().isRevoked());
        Assert.assertFalse(repository.findBySessionId(otherUser.session().getSessionId())
                .orElseThrow().isRevoked());
        // 同一用户的其他设备仍可正常轮换。
        Assert.assertFalse(service.rotate(sameUserOtherDevice.rawToken(), NOW.plusSeconds(2)).rawToken().isEmpty());
        Assert.assertFalse(service.rotate(otherUser.rawToken(), NOW.plusSeconds(2)).rawToken().isEmpty());
    }

    @Test
    public void shouldRevokeSessionIdempotently() {
        RefreshTokenService.IssuedRefreshToken issued =
                service.createSession("user-a", null, null, null, NOW);
        String sessionId = issued.session().getSessionId();

        Assert.assertEquals(1, repository.revokeBySessionId(sessionId, NOW.plusSeconds(1)));
        Assert.assertEquals("重复吊销返回 0，不再改变记录", 0,
                repository.revokeBySessionId(sessionId, NOW.plusSeconds(2)));
        Assert.assertTrue(repository.findBySessionId(sessionId).orElseThrow().isRevoked());
    }

    /** 测试替身：以摘要为索引、以会话 ID 定位记录。 */
    private static class InMemorySessionRepository implements IUserAuthSessionRepository {

        /** 置为 true 时下一次条件轮换返回 false，用于确定性地模拟并发轮换失败。 */
        private boolean failNextRotate;
        private int revokeBySessionIdCalls;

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
            if (failNextRotate) {
                failNextRotate = false;
                return false;
            }
            UserAuthSession session = sessions.get(sessionId);
            if (session == null || !session.getRefreshTokenHash().equals(currentRefreshTokenHash)
                    || session.isRevoked()) {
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
            revokeBySessionIdCalls++;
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
