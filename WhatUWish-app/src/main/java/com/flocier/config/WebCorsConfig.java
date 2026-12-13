package com.flocier.config;

import com.flocier.types.web.config.CorsProperties;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.CorsRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/**
 * 统一 CORS：只允许配置的来源，并开启凭据以便浏览器携带刷新 Cookie。
 * 凭据请求不允许使用通配来源，因此这里从不配置 `*`。
 */
@Configuration
@RequiredArgsConstructor
public class WebCorsConfig implements WebMvcConfigurer {

    private final CorsProperties corsProperties;

    @Override
    public void addCorsMappings(CorsRegistry registry) {
        registry.addMapping("/**")
                .allowedOrigins(corsProperties.getAllowedOrigins().toArray(String[]::new))
                .allowedMethods("GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS")
                .allowedHeaders("*")
                // ETag/Content-Range/Accept-Ranges 供跨源预览读取缓存与 Range 元数据。
                .exposedHeaders("X-Run-Id", "X-Request-Id", "ETag", "Content-Range", "Accept-Ranges")
                .allowCredentials(true)
                .maxAge(3600);
    }
}
