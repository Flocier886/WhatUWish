package com.flocier.types.auth.config;

import lombok.Getter;
import lombok.Setter;
import org.springframework.beans.factory.InitializingBean;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.util.StringUtils;

import java.util.Locale;

/**
 * 账号与令牌配置。密钥只从本地环境或部署环境注入，不写入仓库、不写日志；
 * 未配置或强度不足时应用启动失败，避免以无签名保护的令牌对外提供服务。
 */
@Getter
@Setter
@ConfigurationProperties(prefix = "auth")
public class AuthProperties implements InitializingBean {

    /** HS256 密钥最少字符数。 */
    public static final int MIN_SECRET_LENGTH = 32;

    private Jwt jwt = new Jwt();
    private Refresh refresh = new Refresh();
    private RefreshCookie refreshCookie = new RefreshCookie();
    private Registration registration = new Registration();
    private Bootstrap bootstrap = new Bootstrap();
    private LoginRateLimit loginRateLimit = new LoginRateLimit();

    @Override
    public void afterPropertiesSet() {
        String secret = jwt == null ? null : jwt.getSecret();
        if (!StringUtils.hasText(secret)) {
            throw new IllegalStateException("auth.jwt.secret 未配置：请通过环境变量 AUTH_JWT_SECRET 或本地 profile 注入签名密钥");
        }
        if (secret.length() < MIN_SECRET_LENGTH) {
            throw new IllegalStateException("auth.jwt.secret 长度不足 " + MIN_SECRET_LENGTH + " 个字符");
        }
        if (jwt.getAccessTokenTtlSeconds() <= 0) {
            throw new IllegalStateException("auth.jwt.access-token-ttl-seconds 必须为正数");
        }
        if (refresh.getSlidingDays() <= 0) {
            throw new IllegalStateException("auth.refresh.sliding-days 必须为正数");
        }
        if (refresh.getAbsoluteDays() < refresh.getSlidingDays()) {
            throw new IllegalStateException("auth.refresh.absolute-days 不得小于滑动天数");
        }
        if (!StringUtils.hasText(refreshCookie.getName())) {
            throw new IllegalStateException("auth.refresh-cookie.name 不得为空");
        }
        if (!refreshCookie.getPath().startsWith("/")) {
            throw new IllegalStateException("auth.refresh-cookie.path 必须以 / 开头");
        }
        String sameSite = refreshCookie.getSameSite() == null
                ? "" : refreshCookie.getSameSite().toLowerCase(Locale.ROOT);
        if (!"lax".equals(sameSite) && !"strict".equals(sameSite) && !"none".equals(sameSite)) {
            throw new IllegalStateException("auth.refresh-cookie.same-site 只能是 Lax、Strict 或 None");
        }
        if ("none".equals(sameSite) && !refreshCookie.isSecure()) {
            throw new IllegalStateException("SameSite=None 的刷新 Cookie 必须启用 Secure");
        }
        boolean bootstrapLogin = StringUtils.hasText(bootstrap.getAdminLoginName());
        boolean bootstrapPassword = StringUtils.hasText(bootstrap.getAdminPassword());
        if (bootstrapLogin != bootstrapPassword) {
            throw new IllegalStateException("auth.bootstrap 的登录名与密码必须同时配置或同时留空");
        }
        if (bootstrapPassword && bootstrap.getAdminPassword().length() < 8) {
            throw new IllegalStateException("auth.bootstrap.admin-password 至少 8 个字符");
        }
        if (bootstrapLogin && !StringUtils.hasText(bootstrap.getAdminNickname())) {
            bootstrap.setAdminNickname(bootstrap.getAdminLoginName());
        }
        if (loginRateLimit == null) {
            throw new IllegalStateException("auth.login-rate-limit 配置缺失");
        }
        if (loginRateLimit.getWindowSeconds() <= 0) {
            throw new IllegalStateException("auth.login-rate-limit.window-seconds 必须为正数");
        }
        if (loginRateLimit.getLoginMaxFailures() <= 0) {
            throw new IllegalStateException("auth.login-rate-limit.login-max-failures 必须为正数");
        }
        if (loginRateLimit.getIpMaxFailures() <= 0) {
            throw new IllegalStateException("auth.login-rate-limit.ip-max-failures 必须为正数");
        }
    }

    @Getter
    @Setter
    public static class Jwt {
        /** HS256 签名密钥；只允许外部注入。 */
        private String secret = "";
        /** 访问令牌签发者，校验时必须一致。 */
        private String issuer = "WhatUWish";
        /** 访问令牌有效期，默认 15 分钟。 */
        private long accessTokenTtlSeconds = 900;
    }

    @Getter
    @Setter
    public static class Refresh {
        /** 滑动有效期：每次刷新把过期时间延后这么多天。 */
        private long slidingDays = 30;
        /** 绝对有效期：创建后超过这么多天不再延长。 */
        private long absoluteDays = 365;
    }

    @Getter
    @Setter
    public static class RefreshCookie {
        private String name = "whatuwish_refresh_token";
        private String path = "/api/auth";
        private String sameSite = "Lax";
        private boolean secure = false;
    }

    @Getter
    @Setter
    public static class Registration {
        /** 生产环境可通过配置关闭开放注册。 */
        private boolean enabled = true;
        /**
         * 生产环境开放注册的显式声明；默认 false，只有置为 true 才允许在 prod 下保持开放注册。
         * 生产启动守卫据此阻止“默认 enabled=true 但未声明”的静默开放状态。
         */
        private boolean allowInProd = false;
    }

    @Getter
    @Setter
    public static class LoginRateLimit {
        /** 默认开启；生产应急可关闭，关闭后登录不再累计失败次数。 */
        private boolean enabled = true;
        /** 固定窗口长度，默认 10 分钟。 */
        private long windowSeconds = 600;
        /** 同一登录名在一个窗口内允许的失败次数。 */
        private int loginMaxFailures = 5;
        /** 同一客户端 IP 在一个窗口内允许的失败次数。 */
        private int ipMaxFailures = 20;
    }

    @Getter
    @Setter
    public static class Bootstrap {
        /** 账号表为空时创建的引导管理员登录名；留空则不创建。 */
        private String adminLoginName = "";
        /** 引导管理员初始密码；只从环境读取，不落仓库、不写日志。 */
        private String adminPassword = "";
        private String adminNickname = "管理员";
    }
}
