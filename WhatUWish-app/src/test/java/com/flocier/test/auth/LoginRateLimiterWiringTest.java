package com.flocier.test.auth;

import com.flocier.application.agent.auth.LoginRateLimiter;
import com.flocier.config.AuthPropertiesConfig;
import org.junit.Assert;
import org.junit.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

/**
 * 真实 Spring 装配回归：LoginRateLimiter 必须能通过构造器注入创建。
 *
 * <p>T-20261211-119 修复的 P0：曾存在两个 public 构造器且都无 {@code @Autowired}，
 * 手工 {@code new} 的单测全绿，但 Spring 启动时无法选择构造器。此测试用非 lazy 的
 * {@link ApplicationContextRunner} 启动上下文，确保同样的装配错误会直接失败。</p>
 */
public class LoginRateLimiterWiringTest {

    private final ApplicationContextRunner runner = new ApplicationContextRunner()
            .withUserConfiguration(AuthPropertiesConfig.class)
            .withPropertyValues(
                    "auth.jwt.secret=0123456789abcdef0123456789abcdef",
                    "auth.login-rate-limit.enabled=true",
                    "auth.login-rate-limit.window-seconds=600",
                    "auth.login-rate-limit.login-max-failures=5",
                    "auth.login-rate-limit.ip-max-failures=20");

    @Test
    public void shouldCreateLimiterBeanThroughSpringConstructorInjection() {
        runner.withBean(LoginRateLimiter.class).run(context -> {
            Assert.assertNull("Spring 上下文启动失败: " + context.getStartupFailure(),
                    context.getStartupFailure());

            LoginRateLimiter limiter = context.getBean(LoginRateLimiter.class);
            // Bean 可用：未达阈值的调用应正常放行。
            limiter.requireAllowed("alice", "127.0.0.1");
            limiter.recordFailure("alice", "127.0.0.1");
            limiter.recordSuccess("alice");
            limiter.requireAllowed("alice", "127.0.0.1");
        });
    }
}
