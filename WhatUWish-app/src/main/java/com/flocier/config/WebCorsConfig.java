package com.flocier.config;

import com.flocier.types.web.config.CorsProperties;
import lombok.RequiredArgsConstructor;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.Ordered;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.filter.CorsFilter;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;
import org.springframework.web.servlet.config.annotation.CorsRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

import java.util.List;

/**
 * 统一 CORS：只允许配置的来源，并开启凭据以便浏览器携带刷新 Cookie。
 * 凭据请求不允许使用通配来源，因此这里从不配置 `*`。
 *
 * <p>同一份 {@link CorsConfiguration} 同时用于 MVC 映射和前置 {@link CorsFilter}：
 * 认证过滤器在进入 DispatcherServlet 之前就会直接写出 401/403，若只在 MVC 层处理 CORS，
 * 这些错误响应不会带上 {@code Access-Control-Allow-Origin}，浏览器读不到 401 因而无法进入
 * 刷新分支。前置过滤器仍只使用 {@link CorsProperties} 中的白名单，不会放宽任何来源。</p>
 */
@Configuration
@RequiredArgsConstructor
public class WebCorsConfig implements WebMvcConfigurer {

    private static final List<String> ALLOWED_METHODS = List.of(
            "GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS");
    private static final List<String> EXPOSED_HEADERS = List.of(
            "X-Run-Id", "X-Request-Id", "X-Trace-Id", "ETag", "Content-Range", "Accept-Ranges");
    private static final long MAX_AGE_SECONDS = 3600L;

    private final CorsProperties corsProperties;

    @Override
    public void addCorsMappings(CorsRegistry registry) {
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
        FilterRegistrationBean<CorsFilter> registration = new FilterRegistrationBean<>(new CorsFilter(source));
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
}
