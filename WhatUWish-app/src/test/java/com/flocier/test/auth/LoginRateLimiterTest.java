package com.flocier.test.auth;

import com.flocier.application.agent.auth.LoginRateLimiter;
import com.flocier.types.auth.config.AuthProperties;
import com.flocier.types.auth.exception.LoginRateLimitedException;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;

public class LoginRateLimiterTest {

    private static final String SECRET = "0123456789abcdef0123456789abcdef";
    private static final Instant T0 = Instant.parse("2026-01-01T00:00:00Z");

    private final MutableClock clock = new MutableClock(T0);
    private AuthProperties properties;
    private LoginRateLimiter limiter;

    @Before
    public void setUp() {
        properties = properties();
        limiter = new LoginRateLimiter(properties, clock);
    }

    @Test
    public void shouldBlockLoginNameOnlyOnAttemptAfterConfiguredFailures() {
        for (int i = 0; i < 4; i++) {
            limiter.recordFailure(" Alice ", "198.51.100." + i);
            limiter.requireAllowed("alice", "198.51.100.200");
        }

        limiter.recordFailure("Alice", "198.51.100.10");
        LoginRateLimitedException error = Assert.assertThrows(LoginRateLimitedException.class,
                () -> limiter.requireAllowed("  ALICE  ", "198.51.100.201"));

        Assert.assertEquals(LoginRateLimitedException.CODE, error.getCode());
        Assert.assertEquals(600L, error.getRetryAfterSeconds());
        Assert.assertEquals(LoginRateLimitedException.MESSAGE, error.getMessage());
    }

    @Test
    public void shouldBlockByIpAcrossDifferentLoginNames() {
        for (int i = 0; i < 20; i++) {
            limiter.recordFailure("user-" + i, "203.0.113.7");
        }

        Assert.assertThrows(LoginRateLimitedException.class,
                () -> limiter.requireAllowed("fresh-user", "203.0.113.7"));
        // 其他 IP 不受影响；该 loginName 自身也只有 0 次失败。
        limiter.requireAllowed("fresh-user", "203.0.113.8");
    }

    @Test
    public void shouldClearLoginNameFailuresAfterSuccess() {
        for (int i = 0; i < 5; i++) {
            limiter.recordFailure("alice", "192.0.2." + i);
        }
        Assert.assertThrows(LoginRateLimitedException.class,
                () -> limiter.requireAllowed("alice", "192.0.2.100"));

        limiter.recordSuccess(" ALICE ");

        limiter.requireAllowed("alice", "192.0.2.101");
    }

    @Test
    public void shouldAllowAgainAfterWindowExpires() {
        for (int i = 0; i < 5; i++) {
            limiter.recordFailure("alice", "192.0.2." + i);
        }
        Assert.assertThrows(LoginRateLimitedException.class,
                () -> limiter.requireAllowed("alice", "192.0.2.100"));

        clock.advance(Duration.ofSeconds(590));
        LoginRateLimitedException error = Assert.assertThrows(LoginRateLimitedException.class,
                () -> limiter.requireAllowed("alice", "192.0.2.100"));
        Assert.assertEquals(10L, error.getRetryAfterSeconds());

        clock.advance(Duration.ofSeconds(10));
        limiter.requireAllowed("alice", "192.0.2.100");
    }

    @Test
    public void shouldEvictLeastRecentlyUsedKeyWhenCapacityExceeded() {
        LoginRateLimiter bounded = LoginRateLimiter.withMaxTrackedKeys(properties, clock, 2);
        for (int i = 0; i < 5; i++) {
            bounded.recordFailure("old", "198.51.100." + i);
        }
        Assert.assertThrows(LoginRateLimitedException.class,
                () -> bounded.requireAllowed("old", "198.51.100.100"));

        bounded.recordFailure("middle", "203.0.113.1");
        bounded.recordFailure("new", "203.0.113.2");

        // "old" 是最久未使用的 key，已被淘汰，因此不会无限增长，也不会永久封锁。
        bounded.requireAllowed("old", "198.51.100.101");
    }

    @Test
    public void shouldPassEverythingWhenDisabled() {
        properties.getLoginRateLimit().setEnabled(false);

        for (int i = 0; i < 30; i++) {
            limiter.recordFailure("alice", "203.0.113.9");
        }

        limiter.requireAllowed("alice", "203.0.113.9");
    }

    @Test
    public void shouldFailStartupOnInvalidRateLimitConfiguration() {
        assertInvalid(rateLimit -> rateLimit.setWindowSeconds(0), "window-seconds");
        assertInvalid(rateLimit -> rateLimit.setLoginMaxFailures(0), "login-max-failures");
        assertInvalid(rateLimit -> rateLimit.setIpMaxFailures(-1), "ip-max-failures");
    }

    private void assertInvalid(java.util.function.Consumer<AuthProperties.LoginRateLimit> mutation,
                               String expectedField) {
        AuthProperties invalid = new AuthProperties();
        invalid.getJwt().setSecret(SECRET);
        mutation.accept(invalid.getLoginRateLimit());
        IllegalStateException error = Assert.assertThrows(IllegalStateException.class,
                invalid::afterPropertiesSet);
        Assert.assertTrue(error.getMessage().contains(expectedField));
    }

    private static AuthProperties properties() {
        AuthProperties properties = new AuthProperties();
        properties.getJwt().setSecret(SECRET);
        properties.afterPropertiesSet();
        return properties;
    }

    private static final class MutableClock extends Clock {

        private Instant instant;

        private MutableClock(Instant instant) {
            this.instant = instant;
        }

        void advance(Duration duration) {
            instant = instant.plus(duration);
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return instant;
        }
    }
}
