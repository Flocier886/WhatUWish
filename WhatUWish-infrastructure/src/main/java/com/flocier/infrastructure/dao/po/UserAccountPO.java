package com.flocier.infrastructure.dao.po;

import lombok.Data;

import java.time.LocalDateTime;

/** user_account 表映射；role 与 status 保存枚举名。 */
@Data
public class UserAccountPO {
    private String userId;
    private String loginName;
    private String passwordHash;
    private String nickname;
    private String role;
    private String status;
    private LocalDateTime lastLoginAt;
    private Boolean deleted;
    private LocalDateTime createTime;
    private LocalDateTime updateTime;
}
