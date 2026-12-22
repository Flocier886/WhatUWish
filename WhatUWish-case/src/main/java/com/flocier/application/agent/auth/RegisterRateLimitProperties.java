package com.flocier.application.agent.auth;

import lombok.Getter;
import lombok.Setter;
import org.springframework.beans.factory.InitializingBean;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * 注册接口限流配置（{@code auth.register-rate-limit.*}）。
 *
 * <p>与登录限流分离：注册按客户端 IP 固定窗口计数，每个请求在进入注册编排前先计数，
 * 不区分账号是否存在、是否校验失败，避免通过限流响应推断账号状态。非法阈值在启动时失败，
 * 与登录限流的校验口径一致。</p>
 */
@Getter
@Setter
@ConfigurationProperties(prefix = "auth.register-rate-limit")
public class RegisterRateLimitProperties implements InitializingBean {

    /** 默认开启；生产应急可关闭，关闭后不计数、不限流。 */
    private boolean enabled = true;
    /** 固定窗口长度，默认 10 分钟。 */
    private long windowSeconds = 600;
    /** 同一客户端 IP 在一个窗口内允许的注册请求数（含成功与校验失败）。 */
    private int ipMaxAttempts = 10;

    @Override
    public void afterPropertiesSet() {
        if (windowSeconds <= 0) {
            throw new IllegalStateException("auth.register-rate-limit.window-seconds 必须为正数");
        }
        if (ipMaxAttempts <= 0) {
            throw new IllegalStateException("auth.register-rate-limit.ip-max-attempts 必须为正数");
        }
    }
}
