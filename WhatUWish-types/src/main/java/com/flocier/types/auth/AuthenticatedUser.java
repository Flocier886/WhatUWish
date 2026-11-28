package com.flocier.types.auth;

import lombok.EqualsAndHashCode;
import lombok.Getter;

/**
 * 请求级认证主体。只承载授权所需的身份事实，不保存令牌或密码。
 * {@code sessionId} 指向刷新会话，登出与改密时据此定位可吊销的会话。
 */
@Getter
@EqualsAndHashCode
public final class AuthenticatedUser {

    private final String userId;
    private final String sessionId;
    private final UserRole role;

    public AuthenticatedUser(String userId, String sessionId, UserRole role) {
        if (userId == null || userId.isBlank()) {
            throw new IllegalArgumentException("userId must not be blank");
        }
        this.userId = userId.trim();
        this.sessionId = sessionId == null ? null : sessionId.trim();
        this.role = role == null ? UserRole.USER : role;
    }

    public boolean isAdmin() {
        return role.isAdmin();
    }

    @Override
    public String toString() {
        return "AuthenticatedUser{userId='" + userId + "', sessionId='" + sessionId + "', role=" + role + '}';
    }
}
