package com.flocier.test.auth;

import com.flocier.application.agent.auth.AuthApplicationService;
import com.flocier.application.agent.auth.LoginRateLimiter;
import com.flocier.application.agent.auth.RegisterRateLimitProperties;
import com.flocier.application.agent.auth.RegisterRateLimiter;
import com.flocier.trigger.http.auth.AuthController;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.UserRole;
import com.flocier.types.auth.config.AuthProperties;
import org.junit.After;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.time.Clock;
import java.time.Instant;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

public class AuthControllerTest {

    private final AuthApplicationService authService = Mockito.mock(AuthApplicationService.class);
    private final AuthProperties properties = properties();
    private final LoginRateLimiter loginRateLimiter = new LoginRateLimiter(properties, Clock.systemUTC());
    private final RegisterRateLimiter registerRateLimiter =
            new RegisterRateLimiter(new RegisterRateLimitProperties(), Clock.systemUTC());
    private MockMvc mockMvc;

    @Before
    public void setUp() {
        mockMvc = MockMvcBuilders
                .standaloneSetup(new AuthController(authService, properties, loginRateLimiter, registerRateLimiter))
                .build();
    }

    @After
    public void cleanup() {
        UserRequestContext.clear();
    }

    @Test
    public void shouldRegisterAndSetHttpOnlyRefreshCookie() throws Exception {
        Mockito.when(authService.register(Mockito.eq("alice"), Mockito.eq("correct-horse-1"),
                        Mockito.eq("Alice"), Mockito.any(), Mockito.any(Instant.class)))
                .thenReturn(tokenResult());

        MvcResult result = mockMvc.perform(post("/api/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"loginName\":\"alice\",\"password\":\"correct-horse-1\",\"nickname\":\"Alice\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value("0000"))
                .andExpect(jsonPath("$.error").doesNotExist())
                .andExpect(jsonPath("$.data.accessToken").value("access-token"))
                .andExpect(jsonPath("$.data.account.loginName").value("alice"))
                .andExpect(jsonPath("$.data.refreshToken").doesNotExist())
                .andReturn();

        String setCookie = result.getResponse().getHeader("Set-Cookie");
        Assert.assertNotNull(setCookie);
        Assert.assertTrue(setCookie.contains("whatuwish_refresh_token=raw-refresh-token"));
        Assert.assertTrue(setCookie.contains("Path=/api/auth"));
        Assert.assertTrue(setCookie.contains("HttpOnly"));
        Assert.assertTrue(setCookie.contains("SameSite=Lax"));
        Assert.assertTrue(setCookie.contains("Max-Age=2592000"));
    }

    @Test
    public void shouldRefreshUsingCookieAndRotateCookie() throws Exception {
        Mockito.when(authService.refresh(Mockito.eq("raw-refresh-token"), Mockito.any(), Mockito.any(Instant.class)))
                .thenReturn(tokenResult());

        MvcResult result = mockMvc.perform(post("/api/auth/refresh")
                        .cookie(new jakarta.servlet.http.Cookie("whatuwish_refresh_token", "raw-refresh-token")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.accessToken").value("access-token"))
                .andReturn();

        Assert.assertTrue(result.getResponse().getHeader("Set-Cookie")
                .contains("whatuwish_refresh_token=raw-refresh-token"));
    }

    @Test
    public void shouldLogoutWithClearedCookie() throws Exception {
        MvcResult result = mockMvc.perform(post("/api/auth/logout")
                        .cookie(new jakarta.servlet.http.Cookie("whatuwish_refresh_token", "raw-refresh-token")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value("0000"))
                .andReturn();

        ArgumentCaptor<String> token = ArgumentCaptor.forClass(String.class);
        Mockito.verify(authService).logout(token.capture(), Mockito.any(Instant.class));
        Assert.assertEquals("raw-refresh-token", token.getValue());
        String setCookie = result.getResponse().getHeader("Set-Cookie");
        Assert.assertTrue(setCookie.contains("Max-Age=0"));
    }

    @Test
    public void shouldRequireIdentityForMeAndChangePassword() throws Exception {
        Mockito.when(authService.me("user-a")).thenReturn(accountView());
        UserRequestContext.bind(new AuthenticatedUser("user-a", "session-1", UserRole.USER));

        mockMvc.perform(get("/api/auth/me"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.userId").value("user-a"))
                .andExpect(jsonPath("$.data.role").value("USER"));

        mockMvc.perform(post("/api/auth/change-password")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"oldPassword\":\"old-secret\",\"newPassword\":\"new-secret-123\"}"))
                .andExpect(status().isOk());

        Mockito.verify(authService).changePassword(Mockito.any(AuthenticatedUser.class),
                Mockito.eq("old-secret"), Mockito.eq("new-secret-123"), Mockito.any(Instant.class));
    }

    @Test
    public void shouldLogoutAllForAuthenticatedUser() throws Exception {
        UserRequestContext.bind(new AuthenticatedUser("user-a", "session-1", UserRole.USER));

        mockMvc.perform(post("/api/auth/logout-all"))
                .andExpect(status().isOk());

        Mockito.verify(authService).logoutAll(Mockito.any(AuthenticatedUser.class), Mockito.any(Instant.class));
    }

    private AuthApplicationService.AuthTokenResult tokenResult() {
        return new AuthApplicationService.AuthTokenResult("access-token", 900, accountView(),
                "raw-refresh-token");
    }

    private AuthApplicationService.AccountView accountView() {
        return new AuthApplicationService.AccountView("user-a", "alice", "Alice", UserRole.USER);
    }

    private static AuthProperties properties() {
        AuthProperties properties = new AuthProperties();
        properties.getJwt().setSecret("0123456789abcdef0123456789abcdef");
        properties.afterPropertiesSet();
        return properties;
    }
}
