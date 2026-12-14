package com.flocier.infrastructure.dao.po;

import lombok.Data;

import java.time.LocalDateTime;

/** user_auth_session 表映射；refresh_token_hash 唯一，明文令牌不落库。 */
@Data
public class UserAuthSessionPO {
    private String sessionId;
    private String userId;
    private String refreshTokenHash;
    private String previousRefreshTokenHash;
    private String deviceName;
    private String ip;
    private String userAgent;
    private LocalDateTime expiresAt;
    private LocalDateTime absoluteExpiresAt;
    private LocalDateTime createdAt;
    private LocalDateTime lastSeenAt;
    private LocalDateTime revokedAt;
}
