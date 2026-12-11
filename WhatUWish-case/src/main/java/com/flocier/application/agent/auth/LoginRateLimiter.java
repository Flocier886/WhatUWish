package com.flocier.application.agent.auth;

import com.flocier.types.auth.config.AuthProperties;
import com.flocier.types.auth.exception.LoginRateLimitedException;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;

/**
 * 登录失败限流：loginName（trim + 小写）与客户端 IP 双维度固定窗口计数。
 *
 * <p>单实例内存实现，容量有界；窗口过期后计数自动失效。成功登录只清零 loginName 维度，
 * IP 维度随窗口自然过期，避免同一出口 IP 下的正常用户被一次成功登录"洗白"攻击计数。
 * 多实例之间不共享计数，一致性由部署层另行处理。</p>
 */
@Component
public class LoginRateLimiter {

    /** 单维度最多跟踪的 key 数；超限按最久未使用（LRU）淘汰，防止内存无限增长。 */
    public static final int DEFAULT_MAX_TRACKED_KEYS = 10_000;

    private final AuthProperties.LoginRateLimit config;
    private final Clock clock;
    private final WindowStore loginFailures;
    private final WindowStore ipFailures;

    /**
     * 唯一的 Spring 注入构造器。显式标注 {@code @Autowired}，避免新增其他构造器时
     * 再次出现构造器选择歧义（曾导致正常启动 500 / No default constructor found）。
     */
    @Autowired
    public LoginRateLimiter(AuthProperties authProperties, Clock clock) {
        this(authProperties, clock, DEFAULT_MAX_TRACKED_KEYS);
    }

    private LoginRateLimiter(AuthProperties authProperties, Clock clock, int maxTrackedKeys) {
        if (maxTrackedKeys <= 0) {
            throw new IllegalArgumentException("maxTrackedKeys 必须为正数");
        }
        this.config = authProperties.getLoginRateLimit();
        this.clock = clock;
        this.loginFailures = new WindowStore(maxTrackedKeys);
        this.ipFailures = new WindowStore(maxTrackedKeys);
    }

    /** 测试专用：注入更小的容量上限以便验证 LRU 淘汰；生产使用默认 10k。 */
    public static LoginRateLimiter withMaxTrackedKeys(AuthProperties authProperties, Clock clock,
                                                     int maxTrackedKeys) {
        return new LoginRateLimiter(authProperties, clock, maxTrackedKeys);
    }

    /** 密码校验前调用；任一维度达到阈值即抛出 429 语义的异常。 */
    public void requireAllowed(String loginName, String ip) {
        if (!config.isEnabled()) {
            return;
        }
        long now = clock.millis();
        long windowMillis = windowMillis();
        long loginRetry = loginFailures.retryAfterMillis(loginKey(loginName), now, windowMillis,
                config.getLoginMaxFailures());
        long ipRetry = ipFailures.retryAfterMillis(ipKey(ip), now, windowMillis,
                config.getIpMaxFailures());
        long retryMillis = Math.max(loginRetry, ipRetry);
        if (retryMillis > 0) {
            throw new LoginRateLimitedException(retryAfterSeconds(retryMillis));
        }
    }

    /** 认证失败后调用；同时累计 loginName 与 IP 两个维度。 */
    public void recordFailure(String loginName, String ip) {
        if (!config.isEnabled()) {
            return;
        }
        long now = clock.millis();
        long windowMillis = windowMillis();
        loginFailures.record(loginKey(loginName), now, windowMillis);
        ipFailures.record(ipKey(ip), now, windowMillis);
    }

    /** 登录成功后调用；只清零该 loginName 的失败计数。 */
    public void recordSuccess(String loginName) {
        if (!config.isEnabled()) {
            return;
        }
        loginFailures.remove(loginKey(loginName));
    }

    private long windowMillis() {
        return config.getWindowSeconds() * 1000L;
    }

    private static long retryAfterSeconds(long retryMillis) {
        return Math.max(1L, (retryMillis + 999L) / 1000L);
    }

    private static String loginKey(String loginName) {
        return loginName == null ? "" : loginName.trim().toLowerCase(Locale.ROOT);
    }

    private static String ipKey(String ip) {
        return ip == null ? "" : ip.trim().toLowerCase(Locale.ROOT);
    }

    /**
     * 固定窗口计数器。LinkedHashMap 使用访问顺序，容量超限时淘汰最久未使用的 key；
     * 每次写入前清理过期条目，保证长期运行不残留无限的历史 key。
     */
    private static final class WindowStore {

        private static final class Counter {
            private long windowStartMillis;
            private int count;
        }

        private final int maxKeys;
        private final Map<String, Counter> counters = new LinkedHashMap<>(16, 0.75f, true);

        private WindowStore(int maxKeys) {
            this.maxKeys = maxKeys;
        }

        synchronized void record(String key, long now, long windowMillis) {
            evictExpired(now, windowMillis);
            Counter counter = counters.get(key);
            if (counter == null || now - counter.windowStartMillis >= windowMillis) {
                counter = new Counter();
                counter.windowStartMillis = now;
                counters.put(key, counter);
            }
            counter.count++;
            while (counters.size() > maxKeys) {
                Iterator<String> iterator = counters.keySet().iterator();
                iterator.next();
                iterator.remove();
            }
        }

        synchronized long retryAfterMillis(String key, long now, long windowMillis, int maxFailures) {
            Counter counter = counters.get(key);
            if (counter == null) {
                return 0;
            }
            long elapsed = now - counter.windowStartMillis;
            if (elapsed >= windowMillis) {
                counters.remove(key);
                return 0;
            }
            if (counter.count < maxFailures) {
                return 0;
            }
            return windowMillis - elapsed;
        }

        synchronized void remove(String key) {
            counters.remove(key);
        }

        private void evictExpired(long now, long windowMillis) {
            Iterator<Map.Entry<String, Counter>> iterator = counters.entrySet().iterator();
            while (iterator.hasNext()) {
                Map.Entry<String, Counter> entry = iterator.next();
                if (now - entry.getValue().windowStartMillis >= windowMillis) {
                    iterator.remove();
                }
            }
        }
    }
}
