package com.flocier.types.auth;

import com.flocier.types.auth.exception.AuthenticationException;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;

/**
 * 资源归属的统一规则，供各层边界复用。
 *
 * <ul>
 *   <li>归属等于当前用户：允许；</li>
 *   <li>归属为空（身份接入前的历史数据）：仅 ADMIN 允许；</li>
 *   <li>归属他人：拒绝，管理员也不例外。</li>
 * </ul>
 *
 * <p>对外统一表现为「不存在」，避免暴露资源存在性。各边界自行决定拒绝时使用的
 * 错误码（例如文件会话使用 {@code FILE_SESSION_FORBIDDEN}），因此布尔判定与
 * 通用异常两个入口同时提供。</p>
 */
public final class OwnershipPolicy {

    private OwnershipPolicy() {
    }

    public static boolean canAccess(String currentUserId, UserRole role, String ownerUserId) {
        if (isBlank(currentUserId)) {
            return false;
        }
        if (isLegacyOwner(ownerUserId)) {
            return role != null && role.isAdmin();
        }
        return ownerUserId.equals(currentUserId);
    }

    public static void requireAccess(String currentUserId, UserRole role, String ownerUserId) {
        if (isBlank(currentUserId)) {
            throw new AuthenticationException("UNAUTHENTICATED", "当前请求缺少认证身份");
        }
        if (!canAccess(currentUserId, role, ownerUserId)) {
            throw new ResourceAccessDeniedException("RESOURCE_NOT_FOUND", "资源不存在");
        }
    }

    public static boolean isLegacyOwner(String ownerUserId) {
        return isBlank(ownerUserId);
    }

    private static boolean isBlank(String value) {
        return value == null || value.isBlank();
    }
}
