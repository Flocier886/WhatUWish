package com.flocier.test.auth;

import com.flocier.application.agent.auth.AuthApplicationService;
import com.flocier.trigger.http.auth.AuthController;
import com.flocier.trigger.http.auth.AuthExceptionHandler;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.UserRole;
import com.flocier.types.auth.config.AuthProperties;
import com.flocier.types.auth.exception.AuthValidationException;
import com.flocier.types.auth.exception.AuthenticationException;
import com.flocier.types.auth.exception.AuthorizationException;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.mockito.Mockito;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.time.Instant;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

public class AuthExceptionHandlerTest {

    private final AuthApplicationService authService = Mockito.mock(AuthApplicationService.class);
    private MockMvc mockMvc;

    @Before
    public void setUp() {
        AuthProperties properties = new AuthProperties();
        properties.getJwt().setSecret("0123456789abcdef0123456789abcdef");
        properties.afterPropertiesSet();
        mockMvc = MockMvcBuilders.standaloneSetup(new AuthController(authService, properties))
                .setControllerAdvice(new AuthExceptionHandler())
                .build();
    }

    @After
    public void cleanup() {
        UserRequestContext.clear();
    }

    @Test
    public void shouldReturn401ForAuthenticationFailure() throws Exception {
        Mockito.when(authService.login(Mockito.any(), Mockito.any(), Mockito.any(), Mockito.any(Instant.class)))
                .thenThrow(new AuthenticationException("LOGIN_FAILED", "登录名或密码错误"));

        mockMvc.perform(post("/api/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"loginName\":\"alice\",\"password\":\"bad-password\"}"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("LOGIN_FAILED"))
                .andExpect(jsonPath("$.info").value("登录名或密码错误"));
    }

    @Test
    public void shouldReturn400ForValidationFailure() throws Exception {
        Mockito.when(authService.register(Mockito.any(), Mockito.any(), Mockito.any(), Mockito.any(),
                        Mockito.any(Instant.class)))
                .thenThrow(new AuthValidationException("LOGIN_NAME_EXISTS", "登录名已被占用"));

        mockMvc.perform(post("/api/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"loginName\":\"alice\",\"password\":\"correct-horse\",\"nickname\":\"Alice\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("LOGIN_NAME_EXISTS"));
    }

    @Test
    public void shouldReturn403ForAuthorizationFailure() throws Exception {
        UserRequestContext.bind(new AuthenticatedUser("user-a", "session-1", UserRole.USER));
        Mockito.when(authService.me("user-a"))
                .thenThrow(new AuthorizationException("ADMIN_REQUIRED", "需要管理员权限"));

        mockMvc.perform(get("/api/auth/me"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("ADMIN_REQUIRED"));
    }

    @Test
    public void shouldHideResourceExistenceWith404() throws Exception {
        UserRequestContext.bind(new AuthenticatedUser("user-a", "session-1", UserRole.USER));
        Mockito.doThrow(new ResourceAccessDeniedException("RESOURCE_NOT_FOUND", "资源不存在"))
                .when(authService).changePassword(Mockito.any(), Mockito.any(), Mockito.any(), Mockito.any(Instant.class));

        mockMvc.perform(post("/api/auth/change-password")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"oldPassword\":\"old-secret\",\"newPassword\":\"new-secret-123\"}"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("RESOURCE_NOT_FOUND"));
    }
}
