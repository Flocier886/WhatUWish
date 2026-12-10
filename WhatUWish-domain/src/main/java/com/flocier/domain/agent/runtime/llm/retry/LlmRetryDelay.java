package com.flocier.domain.agent.runtime.llm.retry;

/**
 * 退避时长计算：
 * <ol>
 *   <li>指数退避 {@code base × factor^(attempt-1)}，封顶 maxDelay</li>
 *   <li>provider 给出合理 Retry-After 时优先采用</li>
 *   <li>jitter 在封顶值上乘 0.5–1.0，打散并发重试尖峰</li>
 * </ol>
 */
public final class LlmRetryDelay {

    /** 超过这个时长的 Retry-After 视为不可信（除非比本地退避还短）。 */
    public static final long MAX_REASONABLE_RETRY_AFTER_MS = 5 * 60_000L;

    private LlmRetryDelay() {
    }

    /**
     * @param attempt      1-based 尝试序号（即将进行的第几次）
     * @param retryAfterMs provider 给出的建议等待，可为 null
     */
    public static long calculate(LlmRetryPolicy policy, int attempt, Long retryAfterMs) {
        if (policy == null) {
            return 0L;
        }
        double uncapped = policy.baseDelayMs() * Math.pow(policy.backoffFactor(), Math.max(0, attempt - 1));
        long capped = (long) Math.min(uncapped, policy.maxDelayMs());

        if (isReasonableRetryAfterMs(retryAfterMs, uncapped)) {
            return retryAfterMs;
        }
        if (!policy.jitter() || capped == 0) {
            return capped;
        }
        return Math.round(capped * (0.5d + Math.random() * 0.5d));
    }

    public static long calculate(LlmRetryPolicy policy, int attempt) {
        return calculate(policy, attempt, null);
    }

    private static boolean isReasonableRetryAfterMs(Long value, double exponentialDelayMs) {
        return value != null
                && value >= 0
                && (value <= MAX_REASONABLE_RETRY_AFTER_MS || value < exponentialDelayMs);
    }
}
