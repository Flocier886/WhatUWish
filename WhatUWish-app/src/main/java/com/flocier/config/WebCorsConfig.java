package com.flocier.config;

import com.flocier.types.agent.config.BrowserRelayProperties;
import com.flocier.types.web.config.CorsProperties;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.Ordered;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;
import org.springframework.web.filter.CorsFilter;
import org.springframework.web.servlet.config.annotation.CorsRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * 统一 CORS：只允许配置的来源，并开启凭据以便浏览器携带刷新 Cookie。
 * 凭据请求不允许使用通配来源，因此这里从不配置 `*`。
 *
 * <p>同一份 {@link CorsConfiguration} 同时用于 MVC 映射和前置 {@link CorsFilter}：
 * 认证过滤器在进入 DispatcherServlet 之前就会直接写出 401/403，若只在 MVC 层处理 CORS，
 * 这些错误响应不会带上 {@code Access-Control-Allow-Origin}，浏览器读不到 401 因而无法进入
 * 刷新分支。前置过滤器仍只使用 {@link CorsProperties} 中的白名单，不会放宽任何来源。</p>
 *
 * <p>浏览器扩展 Relay 握手由扩展发起，{@code Origin} 为 {@code chrome-extension://<id>}，
 * 不进入全局白名单。这里仅让配置的 relay 路径与 {@code /api/agent/browser/relay} 别名
 * 跳过前置 CORS 过滤；普通 API 仍按原白名单校验。</p>
 */
@Configuration
public class WebCorsConfig implements WebMvcConfigurer {

    static final String RELAY_ALIAS_PATH = "/api/agent/browser/relay";

    private static final List<String> ALLOWED_METHODS = List.of(
            "GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS");
    private static final List<String> EXPOSED_HEADERS = List.of(
            "X-Run-Id", "X-Request-Id", "X-Trace-Id", "ETag", "Content-Range", "Accept-Ranges");
    private static final long MAX_AGE_SECONDS = 3600L;

    private final CorsProperties corsProperties;
    private final Set<String> relayPaths;

    @Autowired
    public WebCorsConfig(CorsProperties corsProperties,
                         ObjectProvider<BrowserRelayProperties> browserRelayPropertiesProvider) {
        this(corsProperties, browserRelayPropertiesProvider.getIfAvailable());
    }

    public WebCorsConfig(CorsProperties corsProperties, BrowserRelayProperties browserRelayProperties) {
        this.corsProperties = corsProperties;
        this.relayPaths = relayPaths(browserRelayProperties);
    }

    /** 仅需要默认 CORS 配置的测试/调用方使用；默认 relay 路径为 {@code /api/v1/browser/relay}。 */
    public WebCorsConfig(CorsProperties corsProperties) {
        this(corsProperties, new BrowserRelayProperties());
    }

    @Override
    public void addCorsMappings(CorsRegistry registry) {
        // UrlBasedCorsConfigurationSource 按注册顺序匹配；relay 路径必须先于 /** 命中，
        // 否则会被全局白名单在 MVC 层再次以 403 Invalid CORS request 拒绝。
        for (String relayPath : relayPaths) {
            registry.addMapping(relayPath).combine(relayCorsConfiguration());
        }
        registry.addMapping("/**").combine(corsConfiguration());
    }

    /**
     * 注册在认证过滤器（{@code HIGHEST_PRECEDENCE + 20}）与 trace 过滤器之前，
     * 保证过滤器层直接写出的错误响应也带有 CORS 头。
     */
    @Bean
    public FilterRegistrationBean<CorsFilter> corsFilterRegistration() {
        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/**", corsConfiguration());
        FilterRegistrationBean<CorsFilter> registration =
                new FilterRegistrationBean<>(new RelayPathAwareCorsFilter(source, relayPaths));
        registration.addUrlPatterns("/*");
        registration.setOrder(Ordered.HIGHEST_PRECEDENCE + 5);
        return registration;
    }

    private CorsConfiguration corsConfiguration() {
        CorsConfiguration configuration = new CorsConfiguration();
        configuration.setAllowedOrigins(corsProperties.getAllowedOrigins());
        configuration.setAllowedMethods(ALLOWED_METHODS);
        configuration.setAllowedHeaders(List.of("*"));
        // X-Trace-Id 供跨源客户端读取服务端错误关联 ID；ETag/Content-Range/Accept-Ranges 供跨源预览读取缓存与 Range 元数据。
        configuration.setExposedHeaders(EXPOSED_HEADERS);
        configuration.setAllowCredentials(true);
        configuration.setMaxAge(MAX_AGE_SECONDS);
        return configuration;
    }

    /**
     * 仅用于 relay 路径的 MVC CORS 配置：与 WebSocket handler 的
     * {@code setAllowedOriginPatterns("*")} 保持一致，接受扩展 Origin。
     * 普通 API 仍使用 {@link #corsConfiguration()} 白名单。
     */
    private CorsConfiguration relayCorsConfiguration() {
        CorsConfiguration configuration = new CorsConfiguration();
        configuration.setAllowedOrigins(List.of());
        configuration.setAllowedOriginPatterns(List.of("*"));
        configuration.setAllowedMethods(ALLOWED_METHODS);
        configuration.setAllowedHeaders(List.of("*"));
        configuration.setExposedHeaders(EXPOSED_HEADERS);
        configuration.setAllowCredentials(true);
        configuration.setMaxAge(MAX_AGE_SECONDS);
        return configuration;
    }

    private static Set<String> relayPaths(BrowserRelayProperties properties) {
        Set<String> paths = new LinkedHashSet<>();
        String configured = properties == null ? null : properties.getPath();
        if (configured == null || configured.trim().isEmpty()) {
            configured = new BrowserRelayProperties().getPath();
        }
        paths.add(normalizePath(configured));
        paths.add(RELAY_ALIAS_PATH);
        return Set.copyOf(paths);
    }

    private static String normalizePath(String path) {
        String normalized = path.trim();
        while (normalized.length() > 1 && normalized.endsWith("/")) {
            normalized = normalized.substring(0, normalized.length() - 1);
        }
        return normalized;
    }

    /**
     * 仅对 relay 路径跳过 CORS 过滤；其它路径仍走原 {@link CorsFilter} 白名单逻辑。
     * Relay 握手是否为合法 token 由 {@code BrowserRelayHandshakeInterceptor} 判定。
     */
    private static final class RelayPathAwareCorsFilter extends CorsFilter {

        private final Set<String> excludedPaths;

        private RelayPathAwareCorsFilter(CorsConfigurationSource source, Set<String> excludedPaths) {
            super(source);
            this.excludedPaths = excludedPaths;
        }

        @Override
        protected boolean shouldNotFilter(HttpServletRequest request) {
            return excludedPaths.contains(requestPath(request));
        }

        private static String requestPath(HttpServletRequest request) {
            String uri = request.getRequestURI();
            String contextPath = request.getContextPath();
            if (contextPath != null && !contextPath.isEmpty() && uri.startsWith(contextPath)) {
                uri = uri.substring(contextPath.length());
            }
            return normalizePath(uri);
        }
    }
}
