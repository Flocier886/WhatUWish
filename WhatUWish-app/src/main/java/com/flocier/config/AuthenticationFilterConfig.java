package com.flocier.config;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.flocier.application.agent.auth.AuthApplicationService;
import com.flocier.trigger.http.auth.AuthenticationFilter;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.Ordered;

/** 把认证过滤器注册在业务过滤器之前，覆盖全部请求路径。 */
@Configuration
public class AuthenticationFilterConfig {

    @Bean
    public FilterRegistrationBean<AuthenticationFilter> authenticationFilterRegistration(
            AuthApplicationService authApplicationService, ObjectMapper objectMapper) {
        FilterRegistrationBean<AuthenticationFilter> registration = new FilterRegistrationBean<>();
        registration.setFilter(new AuthenticationFilter(authApplicationService, objectMapper));
        registration.addUrlPatterns("/*");
        registration.setOrder(Ordered.HIGHEST_PRECEDENCE + 20);
        return registration;
    }
}
