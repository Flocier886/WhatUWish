package com.flocier.test.auth;

import com.flocier.application.agent.auth.RegisterRateLimitProperties;
import com.flocier.application.agent.auth.RegisterRateLimiter;
import com.flocier.config.AuthPropertiesConfig;
import org.junit.Assert;
import org.junit.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

/**
 * 真实 Spring 装配回归：RegisterRateLimiter 必须能通过构造器注入创建，并绑定
 * {@code auth.register-rate-limit.*} 配置。
 */
public class RegisterRateLimiterWiringTest {

    private final ApplicationContextRunner runner = new ApplicationContextRunner()
            .withUserConfiguration(AuthPropertiesConfig.class)
            .withPropertyValues(
                    "auth.jwt.secret=0123456789abcdef0123456789abcdef",
                    "auth.login-rate-limit.enabled=true",
                    "auth.login-rate-limit.window-seconds=600",
                    "auth.login-rate-limit.login-max-failures=5",
                    "auth.login-rate-limit.ip-max-failures=20",
                    "auth.register-rate-limit.enabled=true",
                    "auth.register-rate-limit.window-seconds=600",
                    "auth.register-rate-limit.ip-max-attempts=3");

    @Test
    public void shouldCreateLimiterBeanThroughSpringConstructorInjection() {
        runner.withBean(RegisterRateLimiter.class).run(context -> {
            Assert.assertNull("Spring 上下文启动失败: " + context.getStartupFailure(),
                    context.getStartupFailure());

            RegisterRateLimitProperties properties = context.getBean(RegisterRateLimitProperties.class);
            Assert.assertEquals(3, properties.getIpMaxAttempts());
            Assert.assertEquals(600L, properties.getWindowSeconds());
            Assert.assertTrue(properties.isEnabled());

            RegisterRateLimiter limiter = context.getBean(RegisterRateLimiter.class);
            limiter.checkAndRecord("127.0.0.1");
        });
    }
}
