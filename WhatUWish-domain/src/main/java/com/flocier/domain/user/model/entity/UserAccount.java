package com.flocier.domain.user.model.entity;

import com.flocier.domain.user.model.enums.UserAccountStatus;
import com.flocier.types.auth.UserRole;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.Instant;

/**
 * 用户账号。密码只保存 BCrypt 单向哈希；软删除账号保留登录名占用，
 * 不参与登录与刷新。
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class UserAccount {

    private String userId;
    /** 规范化后的登录名：去除首尾空白并转小写。 */
    private String loginName;
    /** BCrypt 密码哈希，不保存明文或可逆密文。 */
    private String passwordHash;
    private String nickname;
    @Builder.Default
    private UserRole role = UserRole.USER;
    @Builder.Default
    private UserAccountStatus status = UserAccountStatus.ENABLED;
    private Instant lastLoginAt;
    @Builder.Default
    private boolean deleted = false;
    private Instant createdAt;
    private Instant updatedAt;

    /** 只有未删除且启用的账号可以登录或刷新。 */
    public boolean canLogin() {
        return !deleted && status == UserAccountStatus.ENABLED;
    }

    public void recordLogin(Instant at) {
        this.lastLoginAt = at;
        this.updatedAt = at;
    }

    public void changePassword(String newPasswordHash, Instant at) {
        this.passwordHash = newPasswordHash;
        this.updatedAt = at;
    }

    public void disable(Instant at) {
        this.status = UserAccountStatus.DISABLED;
        this.updatedAt = at;
    }

    public void enable(Instant at) {
        this.status = UserAccountStatus.ENABLED;
        this.updatedAt = at;
    }

    /** 注销必须同时禁用，保证「已注销账号不可登录」是实体不变量。 */
    public void softDelete(Instant at) {
        this.deleted = true;
        this.status = UserAccountStatus.DISABLED;
        this.updatedAt = at;
    }
}
