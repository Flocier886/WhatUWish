package com.flocier.application.agent.auth;

import com.flocier.domain.user.adapter.repository.IUserAccountRepository;
import com.flocier.domain.user.model.entity.UserAccount;
import com.flocier.domain.user.model.enums.UserAccountStatus;
import com.flocier.domain.user.model.query.UserAccountQuery;
import com.flocier.types.auth.UserRole;
import com.flocier.types.auth.exception.AuthValidationException;
import com.flocier.types.auth.exception.AuthenticationException;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import com.flocier.types.exception.ConflictException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;

/**
 * 管理端账号生命周期：查询、启停、注销。
 *
 * <p>保护规则：管理员不能操作自己；不能停用或注销最后一个可用 ADMIN；
 * 已注销账号不可再变更状态，但重复注销保持幂等。停用与注销会立即吊销该账号的
 * 全部刷新会话，access token 由既有 {@code verifyAccessToken} 的账号/会话检查即时失效。</p>
 */
@Service
public class UserAccountAdminService {

    private static final int DEFAULT_PAGE = 1;
    private static final int DEFAULT_SIZE = 20;
    private static final int MAX_SIZE = 100;
    private static final char LIKE_ESCAPE = '!';

    private final IUserAccountRepository accountRepository;
    private final RefreshTokenService refreshTokenService;

    public UserAccountAdminService(IUserAccountRepository accountRepository,
                                   RefreshTokenService refreshTokenService) {
        this.accountRepository = accountRepository;
        this.refreshTokenService = refreshTokenService;
    }

    @Transactional(readOnly = true)
    public AdminAccountPage list(String q, String role, String status, Boolean deleted,
                                 Integer page, Integer size) {
        int pageNo = page == null ? DEFAULT_PAGE : page;
        int pageSize = size == null ? DEFAULT_SIZE : size;
        if (pageNo < 1) {
            throw new AuthValidationException("INVALID_PAGE_REQUEST", "分页页码必须大于等于 1");
        }
        if (pageSize < 1 || pageSize > MAX_SIZE) {
            throw new AuthValidationException("INVALID_PAGE_REQUEST", "每页数量必须在 1 到 100 之间");
        }
        UserAccountQuery query = UserAccountQuery.builder()
                .q(escapeLike(q))
                .role(parseFilterRole(role))
                .status(parseFilterStatus(status))
                .deleted(Boolean.TRUE.equals(deleted))
                .limit(pageSize)
                .offset((long) (pageNo - 1) * pageSize)
                .build();
        long total = accountRepository.count(query);
        List<AdminAccountView> items = accountRepository.findPage(query).stream()
                .map(AdminAccountView::from)
                .toList();
        return new AdminAccountPage(items, pageNo, pageSize, total);
    }

    @Transactional(readOnly = true)
    public AdminAccountView detail(String userId) {
        return AdminAccountView.from(requireAccount(userId));
    }

    @Transactional
    public AdminAccountView updateStatus(String actingUserId, String targetUserId, String status, Instant now) {
        UserAccountStatus targetStatus = parseStatus(status);
        UserAccount account = requireAccount(targetUserId);
        requireNotSelf(actingUserId, targetUserId);
        if (account.isDeleted()) {
            throw new ConflictException("ACCOUNT_DELETED", "账号已注销，不能修改状态");
        }
        if (account.getStatus() == targetStatus) {
            // 同状态幂等：不写库、不改 updatedAt；DISABLED 重复执行仍确保会话已吊销。
            if (targetStatus == UserAccountStatus.DISABLED) {
                revokeAllSessions(account, now);
            }
            return AdminAccountView.from(account);
        }
        if (targetStatus == UserAccountStatus.DISABLED) {
            requireNotLastEnabledAdmin(account);
            account.disable(now);
            accountRepository.update(account);
            revokeAllSessions(account, now);
        } else {
            account.enable(now);
            accountRepository.update(account);
        }
        return AdminAccountView.from(account);
    }

    @Transactional
    public AdminAccountView delete(String actingUserId, String targetUserId, Instant now) {
        UserAccount account = requireAccount(targetUserId);
        requireNotSelf(actingUserId, targetUserId);
        if (account.isDeleted()) {
            // 幂等注销：不重复写库，也不重复吊销。
            return AdminAccountView.from(account);
        }
        requireNotLastEnabledAdmin(account);
        account.softDelete(now);
        accountRepository.update(account);
        revokeAllSessions(account, now);
        return AdminAccountView.from(account);
    }

    private UserAccount requireAccount(String userId) {
        return accountRepository.findByUserId(userId)
                .orElseThrow(() -> new ResourceAccessDeniedException("RESOURCE_NOT_FOUND", "资源不存在"));
    }

    private void requireNotSelf(String actingUserId, String targetUserId) {
        // service 是公开入口：缺操作人身份必须明确拒绝，不能静默放行。
        if (!StringUtils.hasText(actingUserId)) {
            throw new AuthenticationException("UNAUTHENTICATED", "当前请求缺少认证身份");
        }
        if (actingUserId.equals(targetUserId)) {
            throw new ConflictException("ACCOUNT_SELF_ACTION_FORBIDDEN", "不能对自己的账号执行该操作");
        }
    }

    /**
     * 只有「当前可登录的 ADMIN 并会因此变为不可登录」才需要保护检查。
     * 锁定读取必须发生在写事务内，避免并发停用绕过最后一个管理员判断。
     */
    private void requireNotLastEnabledAdmin(UserAccount account) {
        if (account.getRole() != UserRole.ADMIN || !account.canLogin()) {
            return;
        }
        List<UserAccount> enabledAdmins = accountRepository.findEnabledAdminsForUpdate();
        if (enabledAdmins.size() <= 1) {
            throw new ConflictException("LAST_ADMIN_PROTECTED", "不能停用或注销最后一个可用管理员");
        }
    }

    private void revokeAllSessions(UserAccount account, Instant now) {
        refreshTokenService.revokeAll(account.getUserId(), now, null);
    }

    private UserRole parseFilterRole(String role) {
        if (!StringUtils.hasText(role)) {
            return null;
        }
        for (UserRole candidate : UserRole.values()) {
            if (candidate.name().equalsIgnoreCase(role.trim())) {
                return candidate;
            }
        }
        throw new AuthValidationException("INVALID_ACCOUNT_ROLE", "账号角色不合法");
    }

    /** 列表过滤允许省略 status。 */
    private UserAccountStatus parseFilterStatus(String status) {
        if (!StringUtils.hasText(status)) {
            return null;
        }
        return parseStatus(status);
    }

    /** PATCH 必须显式提供合法状态。 */
    private UserAccountStatus parseStatus(String status) {
        if (!StringUtils.hasText(status)) {
            throw new AuthValidationException("INVALID_ACCOUNT_STATUS", "账号状态不合法");
        }
        for (UserAccountStatus candidate : UserAccountStatus.values()) {
            if (candidate.name().equalsIgnoreCase(status.trim())) {
                return candidate;
            }
        }
        throw new AuthValidationException("INVALID_ACCOUNT_STATUS", "账号状态不合法");
    }

    /** 省略或空白 q 表示不搜索；其他字符转义 LIKE 通配符，避免通配注入。 */
    private String escapeLike(String q) {
        if (!StringUtils.hasText(q)) {
            return null;
        }
        String trimmed = q.trim();
        StringBuilder escaped = new StringBuilder(trimmed.length() + 8);
        for (int i = 0; i < trimmed.length(); i++) {
            char ch = trimmed.charAt(i);
            if (ch == LIKE_ESCAPE || ch == '%' || ch == '_') {
                escaped.append(LIKE_ESCAPE);
            }
            escaped.append(ch);
        }
        return escaped.toString();
    }

    private static LocalDateTime toLocal(Instant instant) {
        return instant == null ? null : LocalDateTime.ofInstant(instant, ZoneId.systemDefault());
    }

    /** 管理端账号视图；只含公开字段。 */
    public record AdminAccountView(String userId, String loginName, String nickname, String role, String status,
                                   boolean deleted, LocalDateTime lastLoginAt, LocalDateTime createdAt,
                                   LocalDateTime updatedAt) {
        static AdminAccountView from(UserAccount account) {
            return new AdminAccountView(account.getUserId(), account.getLoginName(), account.getNickname(),
                    account.getRole() == null ? null : account.getRole().name(),
                    account.getStatus() == null ? null : account.getStatus().name(),
                    account.isDeleted(), toLocal(account.getLastLoginAt()),
                    toLocal(account.getCreatedAt()), toLocal(account.getUpdatedAt()));
        }
    }

    /** 分页结果；page 与 size 回显实际生效值。 */
    public record AdminAccountPage(List<AdminAccountView> items, int page, int size, long total) {
    }
}
