package com.flocier.test.auth;

import com.flocier.application.agent.auth.RegisterRateLimitProperties;
import com.flocier.application.agent.auth.RegisterRateLimiter;
import com.flocier.application.agent.auth.RegisterRateLimitedException;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;

public class RegisterRateLimiterTest {

    private static final Instant T0 = Instant.parse("2026-01-01T00:00:00Z");

    private final MutableClock clock = new MutableClock(T0);
    private RegisterRateLimitProperties properties;
    private RegisterRateLimiter limiter;

    @Before
    public void setUp() {
        properties = new RegisterRateLimitProperties();
        properties.setIpMaxAttempts(3);
        limiter = new RegisterRateLimiter(properties, clock);
    }

    @Test
    public void shouldAllowConfiguredAttemptsThenBlockOnNPlusOne() {
        limiter.checkAndRecord("198.51.100.10");
        limiter.checkAndRecord("198.51.100.10");
        limiter.checkAndRecord("198.51.100.10");

        RegisterRateLimitedException error = Assert.assertThrows(RegisterRateLimitedException.class,
                () -> limiter.checkAndRecord("198.51.100.10"));

        Assert.assertEquals(RegisterRateLimitedException.CODE, error.getCode());
        Assert.assertEquals("REGISTER_RATE_LIMITED", error.getCode());
        Assert.assertEquals(600L, error.getRetryAfterSeconds());
        Assert.assertEquals(RegisterRateLimitedException.MESSAGE, error.getMessage());
    }

    @Test
    public void shouldUseIndependentClientKeysAndNormalizeIp() {
        limiter.checkAndRecord(" 10.0.0.1 ");
        limiter.checkAndRecord("10.0.0.1");
        limiter.checkAndRecord("10.0.0.1");
        Assert.assertThrows(RegisterRateLimitedException.class,
                () -> limiter.checkAndRecord("10.0.0.1"));

        // 其他客户端键不受影响；大写/空白归一化后共享同一计数。
        limiter.checkAndRecord("10.0.0.2");
        limiter.checkAndRecord("10.0.0.2");
        limiter.checkAndRecord("10.0.0.2");
        Assert.assertThrows(RegisterRateLimitedException.class,
                () -> limiter.checkAndRecord("10.0.0.2"));
        limiter.checkAndRecord("10.0.0.3");
    }

    @Test
    public void shouldAllowAgainAfterWindowExpires() {
        limiter.checkAndRecord("192.0.2.10");
        limiter.checkAndRecord("192.0.2.10");
        limiter.checkAndRecord("192.0.2.10");
        Assert.assertThrows(RegisterRateLimitedException.class,
                () -> limiter.checkAndRecord("192.0.2.10"));

        clock.advance(Duration.ofSeconds(590));
        RegisterRateLimitedException error = Assert.assertThrows(RegisterRateLimitedException.class,
                () -> limiter.checkAndRecord("192.0.2.10"));
        Assert.assertEquals(10L, error.getRetryAfterSeconds());

        clock.advance(Duration.ofSeconds(10));
        limiter.checkAndRecord("192.0.2.10");
    }

    @Test
    public void shouldEvictLeastRecentlyUsedKeyWhenCapacityExceeded() {
        properties.setIpMaxAttempts(1);
        RegisterRateLimiter bounded = RegisterRateLimiter.withMaxTrackedKeys(properties, clock, 2);
        bounded.checkAndRecord("old");
        Assert.assertThrows(RegisterRateLimitedException.class, () -> bounded.checkAndRecord("old"));

        bounded.checkAndRecord("middle");
        bounded.checkAndRecord("new");

        // "old" 是最久未使用的 key，已被淘汰，因此不会无限增长，也不会永久封锁。
        bounded.checkAndRecord("old");
    }

    @Test
    public void shouldPassEverythingWhenDisabled() {
        properties.setEnabled(false);

        for (int i = 0; i < 30; i++) {
            limiter.checkAndRecord("203.0.113.9");
        }
    }

    @Test
    public void shouldFailStartupOnInvalidRateLimitConfiguration() {
        assertInvalid(config -> config.setWindowSeconds(0), "window-seconds");
        assertInvalid(config -> config.setIpMaxAttempts(0), "ip-max-attempts");
        assertInvalid(config -> config.setIpMaxAttempts(-1), "ip-max-attempts");
    }

    private void assertInvalid(java.util.function.Consumer<RegisterRateLimitProperties> mutation,
                               String expectedField) {
        RegisterRateLimitProperties invalid = new RegisterRateLimitProperties();
        mutation.accept(invalid);
        IllegalStateException error = Assert.assertThrows(IllegalStateException.class,
                invalid::afterPropertiesSet);
        Assert.assertTrue(error.getMessage().contains(expectedField));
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
