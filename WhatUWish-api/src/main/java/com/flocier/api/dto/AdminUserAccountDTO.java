package com.flocier.api.dto;

import lombok.AllArgsConstructor;
import lombok.Data;

import java.time.LocalDateTime;

/** 管理端账号公开信息；绝不包含密码哈希、令牌或会话摘要。 */
@Data
@AllArgsConstructor
public class AdminUserAccountDTO {
    private String userId;
    private String loginName;
    private String nickname;
    private String role;
    private String status;
    private boolean deleted;
    private LocalDateTime lastLoginAt;
    private LocalDateTime createdAt;
    private LocalDateTime updatedAt;
}
