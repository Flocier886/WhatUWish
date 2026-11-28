package com.flocier.domain.agent.runtime.file;

import java.time.Instant;

/** Run 前创建的文件会话授权记录：只持久化令牌摘要，不保存明文令牌。 */
public record ConversationFileSession(String sessionId, String tokenHash, Instant createdAt, Instant expiresAt,
                                      String userId) {

    /** 兼容身份接入前的调用；归属为空表示历史数据。 */
    public ConversationFileSession(String sessionId, String tokenHash, Instant createdAt, Instant expiresAt) {
        this(sessionId, tokenHash, createdAt, expiresAt, null);
    }
}
