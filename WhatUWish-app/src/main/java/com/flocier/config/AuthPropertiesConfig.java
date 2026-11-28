package com.flocier.config;

import com.flocier.types.auth.config.AuthProperties;
import com.flocier.types.web.config.CorsProperties;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Configuration;

/** 注册认证与 CORS 属性；AuthProperties 在启动时校验密钥，缺失即失败。 */
@Configuration
@EnableConfigurationProperties({AuthProperties.class, CorsProperties.class})
public class AuthPropertiesConfig { }
