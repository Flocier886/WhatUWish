package com.flocier.test.auth;

import com.flocier.domain.user.model.entity.UserAuthSession;
import org.junit.Assert;
import org.junit.Test;

import java.time.Duration;
import java.time.Instant;

public class UserAuthSessionTest {

    private static final Duration SLIDING = Duration.ofDays(30);

    @Test
    public void shouldSlideExpiryOnRotation() {
        Instant created = Instant.parse("2026-11-01T00:00:00Z");
        UserAuthSession session = session(created, created.plus(Duration.ofDays(365)));
        Instant rotatedAt = created.plus(Duration.ofDays(10));

        Instant expiresAt = session.rotate("new-hash", rotatedAt, SLIDING);

        Assert.assertEquals(rotatedAt.plus(SLIDING), expiresAt);
        Assert.assertEquals("new-hash", session.getRefreshTokenHash());
        Assert.assertEquals("上一代摘要用于顺序重放检测", "hash", session.getPreviousRefreshTokenHash());
        Assert.assertEquals(rotatedAt, session.getLastSeenAt());
        Assert.assertTrue(session.isActive(rotatedAt));
    }

    @Test
    public void shouldClampExpiryToAbsoluteLimit() {
        Instant created = Instant.parse("2026-11-01T00:00:00Z");
        Instant absolute = created.plus(Duration.ofDays(365));
        UserAuthSession session = session(created, absolute);
        Instant rotatedAt = absolute.minus(Duration.ofDays(10));

        Instant expiresAt = session.rotate("new-hash", rotatedAt, SLIDING);

        Assert.assertEquals(absolute, expiresAt);
        Assert.assertTrue(session.isActive(absolute.minusSeconds(1)));
        Assert.assertFalse(session.isActive(absolute));
        Assert.assertFalse(session.isActive(absolute.plusSeconds(1)));
    }

    @Test
    public void shouldTreatRevokedOrExpiredSessionAsInactive() {
        Instant created = Instant.parse("2026-11-01T00:00:00Z");
        UserAuthSession session = session(created, created.plus(Duration.ofDays(365)));

        session.revoke(created.plusSeconds(60));

        Assert.assertTrue(session.isRevoked());
        Assert.assertFalse(session.isActive(created.plusSeconds(61)));
        // 重复吊销不覆盖首次吊销时间。
        session.revoke(created.plusSeconds(120));
        Assert.assertEquals(created.plusSeconds(60), session.getRevokedAt());
    }

    private UserAuthSession session(Instant created, Instant absoluteExpiresAt) {
        return UserAuthSession.builder()
                .sessionId("session-1")
                .userId("user-1")
                .refreshTokenHash("hash")
                .createdAt(created)
                .lastSeenAt(created)
                .expiresAt(created.plus(SLIDING))
                .absoluteExpiresAt(absoluteExpiresAt)
                .build();
    }
}
