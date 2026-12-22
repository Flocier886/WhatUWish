package com.flocier.test.auth;

import com.flocier.application.agent.auth.AuthApplicationService;
import com.flocier.application.agent.auth.LoginRateLimiter;
import com.flocier.application.agent.auth.RegisterRateLimitProperties;
import com.flocier.application.agent.auth.RegisterRateLimiter;
import com.flocier.trigger.http.ApiExceptionHandler;
import com.flocier.trigger.http.auth.AuthController;
import com.flocier.types.auth.UserRole;
import com.flocier.types.auth.config.AuthProperties;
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
import java.time.Instant;
import java.time.ZoneOffset;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

public class AuthControllerRateLimitTest {

    private static final String SECRET = "0123456789abcdef0123456789abcdef";
    private static final String LOGIN_FAILED_MESSAGE = "登录名或密码错误";

    private final AuthApplicationService authService = Mockito.mock(AuthApplicationService.class);
    private final AuthProperties properties = properties();
    private final Clock clock = Clock.fixed(Instant.parse("2026-01-01T00:00:00Z"), ZoneOffset.UTC);
    private final LoginRateLimiter loginRateLimiter = new LoginRateLimiter(properties, clock);
    private final RegisterRateLimiter registerRateLimiter =
            new RegisterRateLimiter(new RegisterRateLimitProperties(), clock);
    private MockMvc mockMvc;

    @Before
    public void setUp() {
        mockMvc = MockMvcBuilders
                .standaloneSetup(new AuthController(authService, properties, loginRateLimiter, registerRateLimiter))
                .setControllerAdvice(new ApiExceptionHandler())
                .build();
    }

    @Test
    public void shouldReturn429WithRetryAfterAndStableCodeOnNPlusOneAttempt() throws Exception {
        rejectAllLogins();

        for (int i = 0; i < 5; i++) {
            MvcResult failed = performLogin("alice", "10.1.1.1", 401);
            Assert.assertEquals("LOGIN_FAILED", JsonPath.read(body(failed), "$.code"));
        }

        MvcResult limited = performLogin("alice", "10.1.1.1", 429);
        Assert.assertEquals("600", limited.getResponse().getHeader("Retry-After"));

        String json = body(limited);
        Assert.assertEquals("LOGIN_RATE_LIMITED", JsonPath.read(json, "$.code"));
        Assert.assertEquals("RATE_LIMITED", JsonPath.read(json, "$.error.code"));
        Assert.assertEquals("尝试次数过多，请稍后再试", JsonPath.read(json, "$.info"));
        Assert.assertEquals("尝试次数过多，请稍后再试", JsonPath.read(json, "$.error.message"));
        Assert.assertEquals(Boolean.TRUE, JsonPath.read(json, "$.error.retryable"));
        Assert.assertEquals("RETRY", JsonPath.read(json, "$.error.action"));

        // 第 N+1 次在进入密码校验前就被拦截。
        Mockito.verify(authService, Mockito.times(5)).login(
                Mockito.anyString(), Mockito.anyString(), Mockito.any(), Mockito.any(Instant.class));
    }

    @Test
    public void shouldClearLoginNameCountAfterSuccessfulLogin() throws Exception {
        rejectAllLogins();
        for (int i = 0; i < 4; i++) {
            performLogin("alice", "10.2.2.2", 401);
        }

        Mockito.reset(authService);
        Mockito.when(authService.login(Mockito.anyString(), Mockito.anyString(), Mockito.any(),
                        Mockito.any(Instant.class)))
                .thenReturn(tokenResult());
        performLogin("alice", "10.2.2.2", 200);

        Mockito.reset(authService);
        rejectAllLogins();
        for (int i = 0; i < 4; i++) {
            performLogin("alice", "10.2.2.2", 401);
        }
        // 成功登录清零后，再次累计到 4 次仍不应触发 429。
        performLogin("alice", "10.2.2.2", 401);
    }

    @Test
    public void shouldPassAllAttemptsWhenRateLimitDisabled() throws Exception {
        properties.getLoginRateLimit().setEnabled(false);
        rejectAllLogins();

        for (int i = 0; i < 26; i++) {
            performLogin("alice", "10.3.3.3", 401);
        }

        Mockito.verify(authService, Mockito.times(26)).login(
                Mockito.anyString(), Mockito.anyString(), Mockito.any(), Mockito.any(Instant.class));
    }

    @Test
    public void limitedResponseMustNotRevealWhetherAccountExists() throws Exception {
        rejectAllLogins();

        MvcResult existing = driveToLimit("alice", "10.4.4.4");
        MvcResult unknown = driveToLimit("missing-account", "10.5.5.5");

        String existingBody = body(existing);
        String unknownBody = body(unknown);

        Assert.assertEquals("LOGIN_RATE_LIMITED", JsonPath.read(existingBody, "$.code"));
        Assert.assertEquals((String) JsonPath.read(existingBody, "$.code"),
                (String) JsonPath.read(unknownBody, "$.code"));
        Assert.assertEquals((String) JsonPath.read(existingBody, "$.info"),
                (String) JsonPath.read(unknownBody, "$.info"));
        Assert.assertEquals((String) JsonPath.read(existingBody, "$.error.code"),
                (String) JsonPath.read(unknownBody, "$.error.code"));
        Assert.assertEquals((String) JsonPath.read(existingBody, "$.error.message"),
                (String) JsonPath.read(unknownBody, "$.error.message"));
        Assert.assertEquals((String) JsonPath.read(existingBody, "$.error.action"),
                (String) JsonPath.read(unknownBody, "$.error.action"));
        Assert.assertNull(JsonPath.read(existingBody, "$.data"));
        Assert.assertNull(JsonPath.read(unknownBody, "$.data"));
        Assert.assertFalse(existingBody.contains("alice"));
        Assert.assertFalse(unknownBody.contains("missing-account"));
    }

    private MvcResult driveToLimit(String loginName, String ip) throws Exception {
        for (int i = 0; i < 5; i++) {
            performLogin(loginName, ip, 401);
        }
        return performLogin(loginName, ip, 429);
    }

    private MvcResult performLogin(String loginName, String ip, int expectedStatus) throws Exception {
        return mockMvc.perform(post("/api/auth/login")
                        .with(request -> {
                            request.setRemoteAddr(ip);
                            return request;
                        })
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"loginName\":\"" + loginName + "\",\"password\":\"wrong-password\"}"))
                .andExpect(status().is(expectedStatus))
                .andReturn();
    }

    private void rejectAllLogins() {
        Mockito.when(authService.login(Mockito.anyString(), Mockito.anyString(), Mockito.any(),
                        Mockito.any(Instant.class)))
                .thenThrow(new AuthenticationException("LOGIN_FAILED", LOGIN_FAILED_MESSAGE));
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
}
