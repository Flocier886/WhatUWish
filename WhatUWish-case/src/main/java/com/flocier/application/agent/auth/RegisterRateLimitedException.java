package com.flocier.application.agent.auth;

/**
 * 注册请求次数超过阈值：HTTP 边界统一映射为 429，携带稳定的业务码与 Retry-After 秒数。
 * 限流响应不依赖登录名/账号状态，避免泄露账号是否存在。
 */
public class RegisterRateLimitedException extends RuntimeException {

    public static final String CODE = "REGISTER_RATE_LIMITED";
    public static final String MESSAGE = "注册尝试次数过多，请稍后再试";

    private final long retryAfterSeconds;

    public RegisterRateLimitedException(long retryAfterSeconds) {
        super(MESSAGE);
        this.retryAfterSeconds = retryAfterSeconds;
    }

    public String getCode() {
        return CODE;
    }

    public long getRetryAfterSeconds() {
        return retryAfterSeconds;
    }
}
