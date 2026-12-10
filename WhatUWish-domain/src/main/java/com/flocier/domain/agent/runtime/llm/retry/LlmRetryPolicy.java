package com.flocier.domain.agent.runtime.llm.retry;

import com.flocier.domain.agent.runtime.llm.LlmBehaviorConfig;

/**
 * LLM 重试策略：有界次数、退避曲线与 jitter。
 *
 * <p>{@code maxAttempts} 是总尝试次数（含首次），默认 3（即最多额外重试 2 次）。
 * 取消、鉴权、请求非法、上下文超限等非瞬态失败不会消耗预算，由分类器直接放行。</p>
 */
public record LlmRetryPolicy(int maxAttempts,
                             long baseDelayMs,
                             double backoffFactor,
                             long maxDelayMs,
                             boolean jitter) {

    public static final int DEFAULT_MAX_RETRIES = 2;
    public static final long DEFAULT_BASE_DELAY_MS = 500L;
    public static final double DEFAULT_BACKOFF_FACTOR = 2d;
    public static final long DEFAULT_MAX_DELAY_MS = 5_000L;

    public LlmRetryPolicy {
        if (maxAttempts < 1) {
            maxAttempts = 1;
        }
        if (baseDelayMs < 0) {
            baseDelayMs = 0;
        }
        if (!(backoffFactor > 0)) {
            backoffFactor = DEFAULT_BACKOFF_FACTOR;
        }
        if (maxDelayMs < 0) {
            maxDelayMs = 0;
        }
    }

    public int maxRetries() {
        return Math.max(0, maxAttempts - 1);
    }

    public static LlmRetryPolicy defaults() {
        return new LlmRetryPolicy(
                DEFAULT_MAX_RETRIES + 1,
                DEFAULT_BASE_DELAY_MS,
                DEFAULT_BACKOFF_FACTOR,
                DEFAULT_MAX_DELAY_MS,
                true);
    }

    /** 从行为配置读取；未配置的项沿用默认值。 */
    public static LlmRetryPolicy from(LlmBehaviorConfig behavior) {
        if (behavior == null) {
            return defaults();
        }
        int retries = behavior.getMaxRetries() == null
                ? DEFAULT_MAX_RETRIES : behavior.getMaxRetries();
        long baseDelay = behavior.getRetryBaseDelayMs() == null
                ? DEFAULT_BASE_DELAY_MS : behavior.getRetryBaseDelayMs();
        double factor = behavior.getRetryBackoffFactor() == null
                ? DEFAULT_BACKOFF_FACTOR : behavior.getRetryBackoffFactor();
        long maxDelay = behavior.getRetryMaxDelayMs() == null
                ? DEFAULT_MAX_DELAY_MS : behavior.getRetryMaxDelayMs();
        boolean withJitter = behavior.getRetryJitter() == null
                || Boolean.TRUE.equals(behavior.getRetryJitter());
        return new LlmRetryPolicy(
                Math.max(1, retries + 1),
                Math.max(0, baseDelay),
                factor,
                Math.max(0, maxDelay),
                withJitter);
    }

    public static LlmRetryPolicy noRetry() {
        return new LlmRetryPolicy(1, 0L, DEFAULT_BACKOFF_FACTOR, 0L, false);
    }

    public LlmRetryPolicy withMaxAttempts(int attempts) {
        return new LlmRetryPolicy(attempts, baseDelayMs, backoffFactor, maxDelayMs, jitter);
    }

    public LlmRetryPolicy withMaxRetries(int retries) {
        return withMaxAttempts(Math.max(1, retries + 1));
    }
}
