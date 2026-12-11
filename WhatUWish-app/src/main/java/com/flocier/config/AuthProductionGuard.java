package com.flocier.config;

import com.flocier.types.auth.config.AuthProperties;
import com.flocier.types.web.config.CorsProperties;
import org.springframework.beans.factory.InitializingBean;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.util.List;

/**
 * 仅在生产 profile 生效的认证配置启动守卫。
 *
 * <p>生产漏配时不能以“注册意外开放 + 刷新 Cookie 走明文 HTTP + CORS 通配”的静默不安全状态启动；
 * 这里在 {@link #afterPropertiesSet()} 中快速失败。错误信息只引用配置键与原因，
 * 不回显密钥、Cookie 值、域名或来源值。dev / test profile 不装配该组件，启动行为保持不变。</p>
 */
@Component
@Profile("prod")
public class AuthProductionGuard implements InitializingBean {

    private final AuthProperties authProperties;
    private final CorsProperties corsProperties;

    public AuthProductionGuard(AuthProperties authProperties, CorsProperties corsProperties) {
        this.authProperties = authProperties;
        this.corsProperties = corsProperties;
    }

    @Override
    public void afterPropertiesSet() {
        if (!authProperties.getRefreshCookie().isSecure()) {
            throw new IllegalStateException(
                    "生产环境必须启用安全刷新 Cookie：请设置 auth.refresh-cookie.secure=true");
        }
        if (authProperties.getRegistration().isEnabled()
                && !authProperties.getRegistration().isAllowInProd()) {
            throw new IllegalStateException(
                    "生产环境注册默认关闭；确需开放请显式设置 auth.registration.allow-in-prod=true");
        }

        List<String> allowedOrigins = corsProperties.getAllowedOrigins();
        if (allowedOrigins == null || allowedOrigins.isEmpty()) {
            throw new IllegalStateException(
                    "生产环境必须配置显式 CORS 白名单：app.cors.allowed-origins 不得为空");
        }
        for (String origin : allowedOrigins) {
            if (!StringUtils.hasText(origin) || origin.contains("*")) {
                throw new IllegalStateException(
                        "生产环境必须配置显式 CORS 白名单：app.cors.allowed-origins 不得包含空值或通配符");
            }
        }
    }
}
