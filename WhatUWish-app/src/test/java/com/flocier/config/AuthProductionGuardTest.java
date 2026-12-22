package com.flocier.config;

import org.junit.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 生产认证启动守卫：用真实 Spring 上下文与 profile 激活语义验证，而非直接 new 守卫。
 *
 * <p>覆盖 prod 下安全 Cookie、注册显式开关、CORS 白名单三类失败，以及 dev/test 完全不触发。
 * 失败信息只允许出现配置键与原因，不得回显来源、Cookie 或密钥值。</p>
 */
public class AuthProductionGuardTest {

    private static final String VALID_SECRET = "0123456789abcdef0123456789abcdef";
    private static final String PROD_ORIGIN = "https://app.whatuwish.example";

    /** 默认带一个合法非本机 CORS 来源，便于单独验证其它守卫规则。 */
    private ApplicationContextRunner runner(String... activeProfiles) {
        return baseRunner(activeProfiles)
                .withPropertyValues("app.cors.allowed-origins=" + PROD_ORIGIN);
    }

    /** 不提供 app.cors.allowed-origins，让 CorsProperties 使用默认的 localhost 来源。 */
    private ApplicationContextRunner baseRunner(String... activeProfiles) {
        return new ApplicationContextRunner()
                .withUserConfiguration(AuthProductionGuard.class, AuthPropertiesConfig.class)
                .withInitializer(context -> context.getEnvironment().setActiveProfiles(activeProfiles))
                .withPropertyValues(
                        "auth.jwt.secret=" + VALID_SECRET,
                        "auth.refresh-cookie.secure=false");
    }

    private void assertFailedWithKey(ApplicationContextRunner runner, String configKey) {
        runner.run(context -> {
            assertThat(context).hasFailed();
            Throwable failure = context.getStartupFailure();
            assertThat(failure).hasMessageContaining(configKey);
            // 失败信息不得回显密钥或任何配置值。
            assertThat(failure).hasMessageNotContaining(VALID_SECRET);
        });
    }

    @Test
    public void prodFailsWhenRefreshCookieNotSecure() {
        assertFailedWithKey(runner("prod"), "auth.refresh-cookie.secure");
    }

    @Test
    public void prodFailsWhenRegistrationOpenWithoutExplicitAllow() {
        runner("prod")
                .withPropertyValues("auth.refresh-cookie.secure=true")
                .run(context -> {
                    assertThat(context).hasFailed();
                    Throwable failure = context.getStartupFailure();
                    assertThat(failure).hasMessageContaining("auth.registration.allow-in-prod");
                    assertThat(failure).hasMessageNotContaining(VALID_SECRET);
                });
    }

    @Test
    public void prodStartsWhenRegistrationExplicitlyAllowed() {
        runner("prod")
                .withPropertyValues(
                        "auth.refresh-cookie.secure=true",
                        "auth.registration.enabled=true",
                        "auth.registration.allow-in-prod=true")
                .run(context -> {
                    assertThat(context).hasNotFailed();
                    assertThat(context).hasSingleBean(AuthProductionGuard.class);
                });
    }

    @Test
    public void prodStartsWhenRegistrationDisabled() {
        runner("prod")
                .withPropertyValues(
                        "auth.refresh-cookie.secure=true",
                        "auth.registration.enabled=false")
                .run(context -> {
                    assertThat(context).hasNotFailed();
                    assertThat(context).hasSingleBean(AuthProductionGuard.class);
                });
    }

    @Test
    public void prodFailsWhenCorsOriginIsWildcard() {
        runner("prod")
                .withPropertyValues(
                        "auth.refresh-cookie.secure=true",
                        "auth.registration.enabled=false",
                        "app.cors.allowed-origins=http://evil.example/*")
                .run(context -> {
                    assertThat(context).hasFailed();
                    Throwable failure = context.getStartupFailure();
                    assertThat(failure).hasMessageContaining("app.cors.allowed-origins");
                    assertThat(failure).hasMessageNotContaining("evil.example");
                });
    }

    @Test
    public void prodFailsWhenCorsOriginIsBareStar() {
        runner("prod")
                .withPropertyValues(
                        "auth.refresh-cookie.secure=true",
                        "auth.registration.enabled=false",
                        "app.cors.allowed-origins=*")
                .run(context -> {
                    assertThat(context).hasFailed();
                    assertThat(context.getStartupFailure()).hasMessageContaining("app.cors.allowed-origins");
                });
    }

    @Test
    public void prodFailsWhenCorsAllowlistIsEmpty() {
        runner("prod")
                .withPropertyValues(
                        "auth.refresh-cookie.secure=true",
                        "auth.registration.enabled=false",
                        "app.cors.allowed-origins=")
                .run(context -> {
                    assertThat(context).hasFailed();
                    assertThat(context.getStartupFailure()).hasMessageContaining("app.cors.allowed-origins");
                });
    }

    @Test
    public void prodFailsWhenCorsUsesDefaultLocalhostOrigins() {
        baseRunner("prod")
                .withPropertyValues(
                        "auth.refresh-cookie.secure=true",
                        "auth.registration.enabled=false")
                .run(context -> {
                    assertThat(context).hasFailed();
                    Throwable failure = context.getStartupFailure();
                    assertThat(failure).hasMessageContaining("app.cors.allowed-origins");
                    assertThat(failure).hasMessageNotContaining("localhost");
                });
    }

    @Test
    public void prodFailsWhenCorsExplicitlyIncludesLocalhost() {
        runner("prod")
                .withPropertyValues(
                        "auth.refresh-cookie.secure=true",
                        "auth.registration.enabled=false",
                        "app.cors.allowed-origins=" + PROD_ORIGIN + ",http://localhost:5173")
                .run(context -> {
                    assertThat(context).hasFailed();
                    Throwable failure = context.getStartupFailure();
                    assertThat(failure).hasMessageContaining("app.cors.allowed-origins");
                    assertThat(failure).hasMessageNotContaining("localhost");
                });
    }

    @Test
    public void prodFailsWhenCorsExplicitlyIncludesLoopbackIp() {
        runner("prod")
                .withPropertyValues(
                        "auth.refresh-cookie.secure=true",
                        "auth.registration.enabled=false",
                        "app.cors.allowed-origins=" + PROD_ORIGIN + ",http://127.0.0.1:5173")
                .run(context -> {
                    assertThat(context).hasFailed();
                    Throwable failure = context.getStartupFailure();
                    assertThat(failure).hasMessageContaining("app.cors.allowed-origins");
                    assertThat(failure).hasMessageNotContaining("127.0.0.1");
                });
    }

    @Test
    public void prodFailsWhenCorsExplicitlyIncludesIpv6Loopback() {
        runner("prod")
                .withPropertyValues(
                        "auth.refresh-cookie.secure=true",
                        "auth.registration.enabled=false",
                        "app.cors.allowed-origins=" + PROD_ORIGIN + ",http://[::1]:5173")
                .run(context -> {
                    assertThat(context).hasFailed();
                    Throwable failure = context.getStartupFailure();
                    assertThat(failure).hasMessageContaining("app.cors.allowed-origins");
                    assertThat(failure).hasMessageNotContaining("::1");
                });
    }

    @Test
    public void prodFailsWhenCorsIncludesLocalhostSubdomain() {
        runner("prod")
                .withPropertyValues(
                        "auth.refresh-cookie.secure=true",
                        "auth.registration.enabled=false",
                        "app.cors.allowed-origins=" + PROD_ORIGIN + ",http://app.localhost:5173")
                .run(context -> {
                    assertThat(context).hasFailed();
                    Throwable failure = context.getStartupFailure();
                    assertThat(failure).hasMessageContaining("app.cors.allowed-origins");
                    assertThat(failure).hasMessageNotContaining("app.localhost");
                });
    }

    @Test
    public void devDoesNotActivateGuardEvenWithInsecureConfig() {
        runner("dev").run(context -> {
            assertThat(context).hasNotFailed();
            assertThat(context).doesNotHaveBean(AuthProductionGuard.class);
        });
    }

    @Test
    public void testProfileDoesNotActivateGuardEvenWithInsecureConfig() {
        runner("test").run(context -> {
            assertThat(context).hasNotFailed();
            assertThat(context).doesNotHaveBean(AuthProductionGuard.class);
        });
    }
}
