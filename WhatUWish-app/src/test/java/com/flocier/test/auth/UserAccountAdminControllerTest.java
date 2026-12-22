package com.flocier.test.auth;

import com.flocier.api.dto.AdminUserAccountDTO;
import com.flocier.application.agent.auth.UserAccountAdminService;
import com.flocier.trigger.http.ApiExceptionHandler;
import com.flocier.trigger.http.admin.UserAccountAdminController;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.UserRole;
import com.flocier.types.auth.exception.AuthValidationException;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import com.flocier.types.exception.ConflictException;
import org.junit.After;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;
import org.mockito.ArgumentMatchers;
import org.mockito.Mockito;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.lang.reflect.Field;
import java.time.LocalDateTime;
import java.util.Arrays;
import java.util.List;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** 管理端账号 HTTP 契约：envelope、状态码、操作人来源与敏感字段不泄露。 */
public class UserAccountAdminControllerTest {

    private final UserAccountAdminService service = Mockito.mock(UserAccountAdminService.class);
    private MockMvc mockMvc;

    @Before
    public void setUp() {
        mockMvc = MockMvcBuilders.standaloneSetup(new UserAccountAdminController(service))
                .setControllerAdvice(new ApiExceptionHandler())
                .build();
    }

    @After
    public void tearDown() {
        UserRequestContext.clear();
    }

    @Test
    public void shouldListAccountsWithEnvelopeAndFilters() throws Exception {
        Mockito.when(service.list("ali", "ADMIN", "ENABLED", false, 2, 10))
                .thenReturn(new UserAccountAdminService.AdminAccountPage(List.of(view("ENABLED", false)), 2, 10, 1));

        MvcResult result = mockMvc.perform(get("/api/v1/admin/user-accounts")
                        .param("q", "ali")
                        .param("role", "ADMIN")
                        .param("status", "ENABLED")
                        .param("deleted", "false")
                        .param("page", "2")
                        .param("size", "10"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value("0000"))
                .andExpect(jsonPath("$.error").doesNotExist())
                .andExpect(jsonPath("$.data.page").value(2))
                .andExpect(jsonPath("$.data.size").value(10))
                .andExpect(jsonPath("$.data.total").value(1))
                .andExpect(jsonPath("$.data.items[0].userId").value("user-1"))
                .andExpect(jsonPath("$.data.items[0].status").value("ENABLED"))
                .andReturn();

        Mockito.verify(service).list("ali", "ADMIN", "ENABLED", false, 2, 10);
        assertNoPasswordHash(result.getResponse().getContentAsString());
    }

    @Test
    public void shouldMapMissingAccountTo404() throws Exception {
        Mockito.when(service.detail("missing"))
                .thenThrow(new ResourceAccessDeniedException("RESOURCE_NOT_FOUND", "资源不存在"));

        mockMvc.perform(get("/api/v1/admin/user-accounts/missing"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("RESOURCE_NOT_FOUND"))
                .andExpect(jsonPath("$.error.code").value("NOT_FOUND"));
    }

    @Test
    public void shouldMapMissingAccountOnStatusPatchAndDeleteTo404() throws Exception {
        UserRequestContext.bind(new AuthenticatedUser("admin-1", "session-1", UserRole.ADMIN));
        Mockito.when(service.updateStatus(ArgumentMatchers.eq("admin-1"), ArgumentMatchers.eq("missing"),
                        ArgumentMatchers.eq("DISABLED"), ArgumentMatchers.any()))
                .thenThrow(new ResourceAccessDeniedException("RESOURCE_NOT_FOUND", "资源不存在"));
        Mockito.when(service.delete(ArgumentMatchers.eq("admin-1"), ArgumentMatchers.eq("missing"),
                        ArgumentMatchers.any()))
                .thenThrow(new ResourceAccessDeniedException("RESOURCE_NOT_FOUND", "资源不存在"));

        mockMvc.perform(patch("/api/v1/admin/user-accounts/missing")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"DISABLED\"}"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("RESOURCE_NOT_FOUND"))
                .andExpect(jsonPath("$.error.code").value("NOT_FOUND"))
                .andExpect(jsonPath("$.error.traceId").isNotEmpty())
                .andExpect(jsonPath("$.error.action").value("BACK"));

        mockMvc.perform(delete("/api/v1/admin/user-accounts/missing"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("RESOURCE_NOT_FOUND"))
                .andExpect(jsonPath("$.error.code").value("NOT_FOUND"))
                .andExpect(jsonPath("$.error.traceId").isNotEmpty());

        Mockito.verify(service).updateStatus(ArgumentMatchers.eq("admin-1"), ArgumentMatchers.eq("missing"),
                ArgumentMatchers.eq("DISABLED"), ArgumentMatchers.any());
        Mockito.verify(service).delete(ArgumentMatchers.eq("admin-1"), ArgumentMatchers.eq("missing"),
                ArgumentMatchers.any());
    }

    @Test
    public void shouldUseRequestIdentityAndMapSelfActionTo409() throws Exception {
        UserRequestContext.bind(new AuthenticatedUser("admin-1", "session-1", UserRole.ADMIN));
        Mockito.when(service.updateStatus(ArgumentMatchers.eq("admin-1"), ArgumentMatchers.eq("user-1"),
                        ArgumentMatchers.eq("DISABLED"), ArgumentMatchers.any()))
                .thenThrow(new ConflictException("ACCOUNT_SELF_ACTION_FORBIDDEN", "不能对自己的账号执行该操作"));

        mockMvc.perform(patch("/api/v1/admin/user-accounts/user-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"DISABLED\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("ACCOUNT_SELF_ACTION_FORBIDDEN"))
                .andExpect(jsonPath("$.error.code").value("CONFLICT"))
                .andExpect(jsonPath("$.error.action").value("REFRESH"));

        Mockito.verify(service).updateStatus(ArgumentMatchers.eq("admin-1"), ArgumentMatchers.eq("user-1"),
                ArgumentMatchers.eq("DISABLED"), ArgumentMatchers.any());
    }

    @Test
    public void shouldMapInvalidStatusTo400() throws Exception {
        UserRequestContext.bind(new AuthenticatedUser("admin-1", "session-1", UserRole.ADMIN));
        Mockito.when(service.updateStatus(ArgumentMatchers.any(), ArgumentMatchers.any(),
                        ArgumentMatchers.any(), ArgumentMatchers.any()))
                .thenThrow(new AuthValidationException("INVALID_ACCOUNT_STATUS", "账号状态不合法"));

        mockMvc.perform(patch("/api/v1/admin/user-accounts/user-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"LOCKED\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_ACCOUNT_STATUS"))
                .andExpect(jsonPath("$.error.code").value("VALIDATION_FAILED"));
    }

    @Test
    public void shouldRejectNullJsonBodyAsInvalidStatus() throws Exception {
        UserRequestContext.bind(new AuthenticatedUser("admin-1", "session-1", UserRole.ADMIN));
        Mockito.when(service.updateStatus(ArgumentMatchers.any(), ArgumentMatchers.eq("user-1"),
                        ArgumentMatchers.isNull(), ArgumentMatchers.any()))
                .thenThrow(new AuthValidationException("INVALID_ACCOUNT_STATUS", "账号状态不合法"));

        mockMvc.perform(patch("/api/v1/admin/user-accounts/user-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("null"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_ACCOUNT_STATUS"))
                .andExpect(jsonPath("$.error.code").value("VALIDATION_FAILED"));
    }

    @Test
    public void shouldMapDeletedAndLastAdminConflicts() throws Exception {
        UserRequestContext.bind(new AuthenticatedUser("admin-1", "session-1", UserRole.ADMIN));
        Mockito.when(service.updateStatus(ArgumentMatchers.any(), ArgumentMatchers.eq("deleted-user"),
                        ArgumentMatchers.any(), ArgumentMatchers.any()))
                .thenThrow(new ConflictException("ACCOUNT_DELETED", "账号已注销，不能修改状态"));
        Mockito.when(service.delete(ArgumentMatchers.any(), ArgumentMatchers.eq("last-admin"),
                        ArgumentMatchers.any()))
                .thenThrow(new ConflictException("LAST_ADMIN_PROTECTED", "不能停用或注销最后一个可用管理员"));

        mockMvc.perform(patch("/api/v1/admin/user-accounts/deleted-user")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"ENABLED\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("ACCOUNT_DELETED"));

        mockMvc.perform(delete("/api/v1/admin/user-accounts/last-admin"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("LAST_ADMIN_PROTECTED"));
    }

    @Test
    public void shouldReturnDeletedAccountWithoutPasswordHash() throws Exception {
        UserRequestContext.bind(new AuthenticatedUser("admin-1", "session-1", UserRole.ADMIN));
        Mockito.when(service.delete(ArgumentMatchers.any(), ArgumentMatchers.eq("user-1"),
                        ArgumentMatchers.any()))
                .thenReturn(view("DISABLED", true));

        MvcResult result = mockMvc.perform(delete("/api/v1/admin/user-accounts/user-1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value("0000"))
                .andExpect(jsonPath("$.data.deleted").value(true))
                .andExpect(jsonPath("$.data.status").value("DISABLED"))
                .andReturn();

        assertNoPasswordHash(result.getResponse().getContentAsString());
    }

    @Test
    public void dtoShouldNotDeclarePasswordOrSessionFields() {
        List<String> fields = Arrays.stream(AdminUserAccountDTO.class.getDeclaredFields())
                .map(Field::getName)
                .toList();
        Assert.assertFalse(fields.contains("passwordHash"));
        Assert.assertFalse(fields.contains("refreshToken"));
        Assert.assertFalse(fields.contains("sessionId"));
    }

    private void assertNoPasswordHash(String json) {
        Assert.assertFalse("响应不得包含 passwordHash", json.contains("passwordHash"));
        Assert.assertFalse("响应不得包含 refresh token", json.contains("refreshToken"));
    }

    private UserAccountAdminService.AdminAccountView view(String status, boolean deleted) {
        LocalDateTime time = LocalDateTime.of(2026, 12, 11, 8, 0);
        return new UserAccountAdminService.AdminAccountView("user-1", "alice", "Alice", "USER", status,
                deleted, time, time, time);
    }
}
