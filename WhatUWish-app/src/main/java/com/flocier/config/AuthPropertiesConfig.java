package com.flocier.config;

import com.flocier.application.agent.auth.RegisterRateLimitProperties;
import com.flocier.types.auth.config.AuthProperties;
import com.flocier.types.web.config.CorsProperties;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.time.Clock;

/** 注册认证与 CORS 属性；AuthProperties 在启动时校验密钥，缺失即失败。 */
@Configuration
@EnableConfigurationProperties({AuthProperties.class, CorsProperties.class, RegisterRateLimitProperties.class})
public class AuthPropertiesConfig {

    /** 登录/注册限流等时间敏感逻辑统一通过可注入 Clock 获取时间，便于测试。 */
    @Bean
    public Clock systemClock() {
        return Clock.systemUTC();
    }
}
