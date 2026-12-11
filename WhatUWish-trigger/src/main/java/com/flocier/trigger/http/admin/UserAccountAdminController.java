package com.flocier.trigger.http.admin;

import com.flocier.api.dto.AdminUserAccountDTO;
import com.flocier.api.dto.AdminUserAccountPageDTO;
import com.flocier.api.dto.AdminUserAccountStatusRequestDTO;
import com.flocier.api.response.Response;
import com.flocier.application.agent.auth.UserAccountAdminService;
import com.flocier.types.auth.UserRequestContext;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.time.Instant;
import java.util.List;

/**
 * 管理端账号生命周期入口；路径前缀已由 {@code AuthenticationFilter} 统一要求 ADMIN。
 * 操作人身份只取自请求上下文，不接受客户端指定。
 */
@RestController
@RequestMapping("/api/v1/admin/user-accounts")
@RequiredArgsConstructor
public class UserAccountAdminController {

    private final UserAccountAdminService userAccountAdminService;

    @GetMapping
    public Response<AdminUserAccountPageDTO> list(@RequestParam(value = "q", required = false) String q,
                                                  @RequestParam(value = "role", required = false) String role,
                                                  @RequestParam(value = "status", required = false) String status,
                                                  @RequestParam(value = "deleted", required = false) Boolean deleted,
                                                  @RequestParam(value = "page", required = false) Integer page,
                                                  @RequestParam(value = "size", required = false) Integer size) {
        UserAccountAdminService.AdminAccountPage result =
                userAccountAdminService.list(q, role, status, deleted, page, size);
        List<AdminUserAccountDTO> items = result.items().stream().map(this::toDto).toList();
        return success(new AdminUserAccountPageDTO(items, result.page(), result.size(), result.total()));
    }

    @GetMapping("/{userId}")
    public Response<AdminUserAccountDTO> detail(@PathVariable("userId") String userId) {
        return success(toDto(userAccountAdminService.detail(userId)));
    }

    @PatchMapping("/{userId}")
    public Response<AdminUserAccountDTO> updateStatus(@PathVariable("userId") String userId,
                                                      @RequestBody(required = false)
                                                      AdminUserAccountStatusRequestDTO request) {
        String actingUserId = UserRequestContext.require().getUserId();
        // JSON 字面量 null 可能被反序列化为 null；与空 body/{} 一样交给服务层返回 400。
        String status = request == null ? null : request.getStatus();
        return success(toDto(userAccountAdminService.updateStatus(
                actingUserId, userId, status, Instant.now())));
    }

    @DeleteMapping("/{userId}")
    public Response<AdminUserAccountDTO> delete(@PathVariable("userId") String userId) {
        String actingUserId = UserRequestContext.require().getUserId();
        return success(toDto(userAccountAdminService.delete(actingUserId, userId, Instant.now())));
    }

    private AdminUserAccountDTO toDto(UserAccountAdminService.AdminAccountView view) {
        return new AdminUserAccountDTO(view.userId(), view.loginName(), view.nickname(), view.role(),
                view.status(), view.deleted(), view.lastLoginAt(), view.createdAt(), view.updatedAt());
    }

    private <T> Response<T> success(T data) {
        return Response.<T>builder().code("0000").info("成功").data(data).build();
    }
}
