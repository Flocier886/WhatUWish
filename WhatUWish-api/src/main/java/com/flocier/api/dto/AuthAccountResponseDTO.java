package com.flocier.api.dto;

import lombok.AllArgsConstructor;
import lombok.Data;

/** 账号公开信息；不包含密码哈希、令牌或会话摘要。 */
@Data
@AllArgsConstructor
public class AuthAccountResponseDTO {
    private String userId;
    private String loginName;
    private String nickname;
    private String role;
}
