package com.flocier.domain.user.model.enums;

/** 账号启用状态；禁用账号保留数据但不可登录或刷新。 */
public enum UserAccountStatus {
    ENABLED,
    DISABLED;

    public static UserAccountStatus from(String value) {
        if (value == null) {
            return DISABLED;
        }
        for (UserAccountStatus status : values()) {
            if (status.name().equalsIgnoreCase(value.trim())) {
                return status;
            }
        }
        return DISABLED;
    }
}
