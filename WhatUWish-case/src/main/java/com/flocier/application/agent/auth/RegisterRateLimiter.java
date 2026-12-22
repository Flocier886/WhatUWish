package com.flocier.application.agent.auth;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;

/**
 * 注册接口限流：按客户端 IP 固定窗口计数。
 *
 * <p>与 {@link LoginRateLimiter} 使用独立的计数器，互不占用/污染登录失败计数；
 * 单实例有界内存实现，超限按最久未使用（LRU）淘汰；多实例之间不共享计数（与登录限流
 * 同一部署口径）。每个注册请求在调用注册编排前原子地检查并计数，超限后返回稳定 429，
 * 不暴露账号是否存在。</p>
 */
@Component
public class RegisterRateLimiter {

    /** 最多跟踪的 key 数；超限按最久未使用（LRU）淘汰，防止内存无限增长。 */
    public static final int DEFAULT_MAX_TRACKED_KEYS = 10_000;

    private final RegisterRateLimitProperties config;
    private final Clock clock;
    private final WindowStore attempts;

    /**
     * 唯一的 Spring 注入构造器，显式标注 {@code @Autowired}，避免新增构造器后出现
     * 构造器选择歧义（参见 {@link LoginRateLimiter} 的装配回归）。
     */
    @Autowired
    public RegisterRateLimiter(RegisterRateLimitProperties properties, Clock clock) {
        this(properties, clock, DEFAULT_MAX_TRACKED_KEYS);
    }

    private RegisterRateLimiter(RegisterRateLimitProperties properties, Clock clock, int maxTrackedKeys) {
        if (maxTrackedKeys <= 0) {
            throw new IllegalArgumentException("maxTrackedKeys 必须为正数");
        }
        this.config = properties;
        this.clock = clock;
        this.attempts = new WindowStore(maxTrackedKeys);
    }

    /** 测试专用：注入更小的容量上限以便验证 LRU 淘汰；生产使用默认 10k。 */
    public static RegisterRateLimiter withMaxTrackedKeys(RegisterRateLimitProperties properties, Clock clock,
                                                         int maxTrackedKeys) {
        return new RegisterRateLimiter(properties, clock, maxTrackedKeys);
    }

    /**
     * 注册请求进入编排前调用：检查并累计当前 IP 的窗口计数。
     * 窗口内前 N 次放行，第 N+1 次起抛出 {@link RegisterRateLimitedException}。
     */
    public void checkAndRecord(String ip) {
        if (!config.isEnabled()) {
            return;
        }
        long now = clock.millis();
        long retryMillis = attempts.checkAndRecord(ipKey(ip), now, config.getWindowSeconds() * 1000L,
                config.getIpMaxAttempts());
        if (retryMillis > 0) {
            throw new RegisterRateLimitedException(retryAfterSeconds(retryMillis));
        }
    }

    private static long retryAfterSeconds(long retryMillis) {
        return Math.max(1L, (retryMillis + 999L) / 1000L);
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

        /**
         * 原子检查并计数：未超限则 count++ 并返回 0；已超限则不改计数并返回窗口剩余毫秒。
         */
        synchronized long checkAndRecord(String key, long now, long windowMillis, int maxAttempts) {
            evictExpired(now, windowMillis);
            Counter counter = counters.get(key);
            if (counter == null || now - counter.windowStartMillis >= windowMillis) {
                counter = new Counter();
                counter.windowStartMillis = now;
                counters.put(key, counter);
            }
            if (counter.count >= maxAttempts) {
                return windowMillis - (now - counter.windowStartMillis);
            }
            counter.count++;
            while (counters.size() > maxKeys) {
                Iterator<String> iterator = counters.keySet().iterator();
                iterator.next();
                iterator.remove();
            }
            return 0L;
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
