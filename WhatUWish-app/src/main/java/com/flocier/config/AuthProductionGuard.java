package com.flocier.config;

import com.flocier.types.auth.config.AuthProperties;
import com.flocier.types.web.config.CorsProperties;
import org.springframework.beans.factory.InitializingBean;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.List;
import java.util.Locale;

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
            if (isLocalOrigin(origin)) {
                // application.yml 给 allowed-origins 提供了 localhost 默认值，仅检查“非空且无通配”
                // 会让未显式配置的 prod 通过；这里直接拒绝本机/回环来源，不依赖属性来源推断。
                throw new IllegalStateException(
                        "生产环境 CORS 白名单不得包含本机或回环来源：请通过 app.cors.allowed-origins 显式配置对外域名");
            }
        }
    }

    private boolean isLocalOrigin(String origin) {
        URI uri;
        try {
            uri = new URI(origin.trim());
        } catch (URISyntaxException exception) {
            throw new IllegalStateException(
                    "生产环境 CORS 白名单来源格式无效：请检查 app.cors.allowed-origins");
        }
        String host = uri.getHost();
        if (host == null) {
            throw new IllegalStateException(
                    "生产环境 CORS 白名单来源格式无效：请检查 app.cors.allowed-origins");
        }
        String normalized = host.toLowerCase(Locale.ROOT);
        if (normalized.startsWith("[") && normalized.endsWith("]")) {
            normalized = normalized.substring(1, normalized.length() - 1);
        }
        if (normalized.endsWith(".")) {
            normalized = normalized.substring(0, normalized.length() - 1);
        }
        return "localhost".equals(normalized)
                || normalized.endsWith(".localhost")
                || "::1".equals(normalized)
                || normalized.startsWith("127.");
    }
}
