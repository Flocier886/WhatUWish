package com.flocier.domain.user.model.entity;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.Duration;
import java.time.Instant;

/**
 * 刷新会话。刷新令牌明文只在 Cookie 中流转，这里只保存 SHA-256 摘要。
 * 过期时间采用滑动窗口，并受创建时确定的绝对上限约束。
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class UserAuthSession {

    private String sessionId;
    private String userId;
    /** 刷新令牌 SHA-256 摘要。 */
    private String refreshTokenHash;
    /** 上一代刷新令牌 SHA-256 摘要，仅用于检测顺序重放；未轮换时为 null。 */
    private String previousRefreshTokenHash;
    private String deviceName;
    private String ip;
    private String userAgent;
    /** 滑动过期时间。 */
    private Instant expiresAt;
    /** 绝对过期上限，创建后不再延长。 */
    private Instant absoluteExpiresAt;
    private Instant createdAt;
    private Instant lastSeenAt;
    /** 非空表示已吊销。 */
    private Instant revokedAt;

    public boolean isRevoked() {
        return revokedAt != null;
    }

    public boolean isExpired(Instant now) {
        return !now.isBefore(expiresAt) || !now.isBefore(absoluteExpiresAt);
    }

    public boolean isActive(Instant now) {
        return !isRevoked() && !isExpired(now);
    }

    /**
     * 轮换刷新令牌：记录新摘要与最近使用时间，把滑动过期时间延后，
     * 但不得超过绝对上限。
     *
     * @return 轮换后的滑动过期时间
     */
    public Instant rotate(String newRefreshTokenHash, Instant now, Duration slidingLifetime) {
        // 只保留上一代摘要：多代历史重放仍无法映射，作为已知残余风险登记。
        this.previousRefreshTokenHash = this.refreshTokenHash;
        this.refreshTokenHash = newRefreshTokenHash;
        this.lastSeenAt = now;
        Instant candidate = now.plus(slidingLifetime);
        this.expiresAt = candidate.isAfter(absoluteExpiresAt) ? absoluteExpiresAt : candidate;
        return this.expiresAt;
    }

    public void revoke(Instant at) {
        if (this.revokedAt == null) {
            this.revokedAt = at;
        }
    }
}
