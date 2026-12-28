package com.flocier.test.auth;

import com.flocier.application.agent.auth.AuthApplicationService;
import com.flocier.application.agent.auth.LoginRateLimiter;
import com.flocier.application.agent.auth.RegisterRateLimitProperties;
import com.flocier.application.agent.auth.RegisterRateLimiter;
import com.flocier.trigger.http.ApiExceptionHandler;
import com.flocier.trigger.http.auth.AuthController;
import com.flocier.types.auth.UserRole;
import com.flocier.types.auth.config.AuthProperties;
import com.flocier.types.auth.exception.AuthValidationException;
import com.flocier.types.auth.exception.AuthenticationException;
import com.jayway.jsonpath.JsonPath;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;
import org.mockito.Mockito;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

public class AuthControllerRegisterRateLimitTest {

    private static final String SECRET = "0123456789abcdef0123456789abcdef";

    private final AuthApplicationService authService = Mockito.mock(AuthApplicationService.class);
    private final AuthProperties properties = properties();
    private final MutableClock clock = new MutableClock(Instant.parse("2026-01-01T00:00:00Z"));
    private final RegisterRateLimitProperties registerProperties = registerProperties();
    private final LoginRateLimiter loginRateLimiter = new LoginRateLimiter(properties, clock);
    private final RegisterRateLimiter registerRateLimiter =
            new RegisterRateLimiter(registerProperties, clock);
    private MockMvc mockMvc;

    @Before
    public void setUp() {
        registerProperties.setIpMaxAttempts(3);
        Mockito.when(authService.register(Mockito.anyString(), Mockito.anyString(), Mockito.any(),
                        Mockito.any(), Mockito.any(Instant.class)))
                .thenReturn(tokenResult());
        mockMvc = MockMvcBuilders
                .standaloneSetup(new AuthController(authService, properties, loginRateLimiter, registerRateLimiter))
                .setControllerAdvice(new ApiExceptionHandler())
                .build();
    }

    @Test
    public void shouldReturn429WithRetryAfterAndStableCodeOnNPlusOneAttempt() throws Exception {
        for (int i = 0; i < 3; i++) {
            MvcResult created = performRegister("user-" + i, "10.1.1.1", 200);
            Assert.assertEquals("0000", JsonPath.read(body(created), "$.code"));
        }

        MvcResult limited = performRegister("user-3", "10.1.1.1", 429);
        Assert.assertEquals("600", limited.getResponse().getHeader("Retry-After"));

        String json = body(limited);
        Assert.assertEquals("REGISTER_RATE_LIMITED", JsonPath.read(json, "$.code"));
        Assert.assertEquals("RATE_LIMITED", JsonPath.read(json, "$.error.code"));
        Assert.assertEquals("注册尝试次数过多，请稍后再试", JsonPath.read(json, "$.info"));
        Assert.assertEquals("注册尝试次数过多，请稍后再试", JsonPath.read(json, "$.error.message"));
        Assert.assertEquals(Boolean.TRUE, JsonPath.read(json, "$.error.retryable"));
        Assert.assertEquals("RETRY", JsonPath.read(json, "$.error.action"));
        Assert.assertNull(JsonPath.read(json, "$.data"));

        // 第 N+1 次在进入注册编排前就被拦截。
        Mockito.verify(authService, Mockito.times(3)).register(
                Mockito.anyString(), Mockito.anyString(), Mockito.any(), Mockito.any(), Mockito.any(Instant.class));
    }

    @Test
    public void shouldUseIndependentClientKeys() throws Exception {
        for (int i = 0; i < 3; i++) {
            performRegister("a-" + i, "10.2.2.2", 200);
        }
        performRegister("a-3", "10.2.2.2", 429);

        // 独立客户端键：另一 IP 不受该 IP 限流影响。
        performRegister("b-0", "10.2.2.3", 200);
    }

    @Test
    public void shouldNotRevealWhetherAccountExistsOnLimitedResponse() throws Exception {
        Mockito.reset(authService);
        Mockito.when(authService.register(Mockito.eq("existing"), Mockito.anyString(), Mockito.any(),
                        Mockito.any(), Mockito.any(Instant.class)))
                .thenThrow(new AuthValidationException("LOGIN_NAME_EXISTS", "登录名已被占用"));
        Mockito.when(authService.register(Mockito.eq("fresh"), Mockito.anyString(), Mockito.any(),
                        Mockito.any(), Mockito.any(Instant.class)))
                .thenReturn(tokenResult());

        for (int i = 0; i < 3; i++) {
            performRegister("existing", "10.3.3.3", 400);
        }
        MvcResult existingLimited = performRegister("existing", "10.3.3.3", 429);

        for (int i = 0; i < 3; i++) {
            performRegister("fresh", "10.3.3.4", 200);
        }
        MvcResult freshLimited = performRegister("fresh", "10.3.3.4", 429);

        String existingBody = body(existingLimited);
        String freshBody = body(freshLimited);
        Assert.assertEquals("REGISTER_RATE_LIMITED", JsonPath.read(existingBody, "$.code"));
        Assert.assertEquals((String) JsonPath.read(existingBody, "$.code"),
                (String) JsonPath.read(freshBody, "$.code"));
        Assert.assertEquals((String) JsonPath.read(existingBody, "$.info"),
                (String) JsonPath.read(freshBody, "$.info"));
        Assert.assertEquals((String) JsonPath.read(existingBody, "$.error.code"),
                (String) JsonPath.read(freshBody, "$.error.code"));
        Assert.assertEquals((String) JsonPath.read(existingBody, "$.error.message"),
                (String) JsonPath.read(freshBody, "$.error.message"));
        Assert.assertEquals((String) JsonPath.read(existingBody, "$.error.action"),
                (String) JsonPath.read(freshBody, "$.error.action"));
        Assert.assertFalse(existingBody.contains("existing"));
        Assert.assertFalse(freshBody.contains("fresh"));
    }

    @Test
    public void registerLimitMustNotBlockLoginFromSameIp() throws Exception {
        Mockito.when(authService.login(Mockito.anyString(), Mockito.anyString(), Mockito.any(),
                        Mockito.any(Instant.class)))
                .thenReturn(tokenResult());

        for (int i = 0; i < 3; i++) {
            performRegister("r-" + i, "10.4.4.4", 200);
        }
        performRegister("r-3", "10.4.4.4", 429);

        // 注册限流耗尽后，同一 IP 登录仍正常放行。
        mockMvc.perform(post("/api/auth/login")
                        .with(request -> {
                            request.setRemoteAddr("10.4.4.4");
                            return request;
                        })
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"loginName\":\"alice\",\"password\":\"correct-horse-1\"}"))
                .andExpect(status().isOk());
    }

    @Test
    public void loginFailuresMustNotConsumeRegisterQuota() throws Exception {
        Mockito.when(authService.login(Mockito.anyString(), Mockito.anyString(), Mockito.any(),
                        Mockito.any(Instant.class)))
                .thenThrow(new AuthenticationException("LOGIN_FAILED", "登录名或密码错误"));

        for (int i = 0; i < 5; i++) {
            mockMvc.perform(post("/api/auth/login")
                            .with(request -> {
                                request.setRemoteAddr("10.5.5.5");
                                return request;
                            })
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"loginName\":\"alice\",\"password\":\"wrong-password\"}"))
                    .andExpect(status().isUnauthorized());
        }

        // 登录失败计数与注册计数分离，不消耗同一 IP 的注册配额。
        performRegister("after-login-failures", "10.5.5.5", 200);
    }

    @Test
    public void shouldPassAllAttemptsWhenRateLimitDisabled() throws Exception {
        registerProperties.setEnabled(false);

        for (int i = 0; i < 15; i++) {
            performRegister("disabled-" + i, "10.6.6.6", 200);
        }

        Mockito.verify(authService, Mockito.times(15)).register(
                Mockito.anyString(), Mockito.anyString(), Mockito.any(), Mockito.any(), Mockito.any(Instant.class));
    }

    @Test
    public void shouldResetQuotaAfterWindowExpires() throws Exception {
        for (int i = 0; i < 3; i++) {
            performRegister("w-" + i, "10.7.7.7", 200);
        }
        performRegister("w-3", "10.7.7.7", 429);

        clock.advance(Duration.ofSeconds(601));
        performRegister("w-4", "10.7.7.7", 200);
    }

    private MvcResult performRegister(String loginName, String ip, int expectedStatus) throws Exception {
        return mockMvc.perform(post("/api/auth/register")
                        .with(request -> {
                            request.setRemoteAddr(ip);
                            return request;
                        })
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"loginName\":\"" + loginName + "\",\"password\":\"correct-horse-1\","
                                + "\"nickname\":\"Nick\"}"))
                .andExpect(status().is(expectedStatus))
                .andReturn();
    }

    private String body(MvcResult result) throws Exception {
        return result.getResponse().getContentAsString(StandardCharsets.UTF_8);
    }

    private AuthApplicationService.AuthTokenResult tokenResult() {
        return new AuthApplicationService.AuthTokenResult("access-token", 900,
                new AuthApplicationService.AccountView("user-a", "alice", "Alice", UserRole.USER),
                "raw-refresh-token");
    }

    private static AuthProperties properties() {
        AuthProperties properties = new AuthProperties();
        properties.getJwt().setSecret(SECRET);
        properties.afterPropertiesSet();
        return properties;
    }

    private static RegisterRateLimitProperties registerProperties() {
        RegisterRateLimitProperties properties = new RegisterRateLimitProperties();
        properties.afterPropertiesSet();
        return properties;
    }

    private static final class MutableClock extends Clock {

        private Instant instant;

        private MutableClock(Instant instant) {
            this.instant = instant;
        }

        void advance(Duration duration) {
            instant = instant.plus(duration);
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return instant;
        }
    }
}
