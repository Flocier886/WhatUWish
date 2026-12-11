package com.flocier.types.auth.exception;

/**
 * 登录失败次数超过阈值：HTTP 边界统一映射为 429，携带稳定的业务码与 Retry-After 秒数。
 * 限流响应不区分账号是否存在，与密码错误的登录失败语义保持一致。
 */
public class LoginRateLimitedException extends RuntimeException {

    public static final String CODE = "LOGIN_RATE_LIMITED";
    public static final String MESSAGE = "尝试次数过多，请稍后再试";

    private final long retryAfterSeconds;

    public LoginRateLimitedException(long retryAfterSeconds) {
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
