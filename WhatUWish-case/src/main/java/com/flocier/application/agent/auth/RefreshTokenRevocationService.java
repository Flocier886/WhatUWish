package com.flocier.application.agent.auth;

import com.flocier.domain.user.adapter.repository.IUserAuthSessionRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.time.Instant;

/**
 * 刷新会话链吊销的独立事务入口。
 *
 * <p>刷新令牌重放或账号不可用会让调用方随后抛出 401；如果吊销与会话轮换共用外层事务，
 * 异常回滚会把吊销一起撤销。这里用 {@link Propagation#REQUIRES_NEW} 挂起可能存在的
 * 外层事务，在独立事务内按 {@code sessionId} 提交吊销，保证 401 返回后会话仍为已吊销。</p>
 *
 * <p>只按主键更新单个会话：不触达同一用户的其他设备，也不做全表更新。
 * {@code revokeBySessionId} 带有 {@code revoked_at IS NULL} 条件，重复调用幂等。</p>
 */
@Service
public class RefreshTokenRevocationService {

    private final IUserAuthSessionRepository sessionRepository;

    public RefreshTokenRevocationService(IUserAuthSessionRepository sessionRepository) {
        this.sessionRepository = sessionRepository;
    }

    /**
     * 在独立事务中吊销单个刷新会话。
     *
     * @return 实际被吊销的会话数；会话不存在或已吊销时返回 0
     */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public int revokeSession(String sessionId, Instant revokedAt) {
        if (!StringUtils.hasText(sessionId)) {
            return 0;
        }
        return sessionRepository.revokeBySessionId(sessionId, revokedAt);
    }
}
