package com.flocier.types.auth;

/** 账号角色。未知值不会提升权限，按 USER 处理。 */
public enum UserRole {
    USER,
    ADMIN;

    public static UserRole fromClaim(String value) {
        if (value == null) {
            return USER;
        }
        for (UserRole role : values()) {
            if (role.name().equalsIgnoreCase(value.trim())) {
                return role;
            }
        }
        return USER;
    }

    public boolean isAdmin() {
        return this == ADMIN;
    }
}
