package com.flocier.application.agent.file;

import com.flocier.application.agent.runtimeevent.history.SessionLifecycleService;
import com.flocier.types.file.exception.ConversationFileAccessException;

import com.flocier.domain.agent.file.ConversationFileRepository;
import com.flocier.domain.agent.file.ConversationFileSession;
import com.flocier.domain.agent.ledger.adapter.repository.ISessionLedgerRepository;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.OwnershipPolicy;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.time.Duration;
import java.time.Instant;
import java.util.UUID;

/**
 * Run 前文件会话的身份记录与归属校验。
 *
 * <p>上传、列表、预览、下载、删除都以会话归属为边界：他人会话与普通用户读取空归属历史
 * 统一返回 {@code FILE_SESSION_FORBIDDEN}；管理员只额外放行升级前的空归属会话。</p>
 */
@Service
public class ConversationFileSessionService {
    private final ConversationFileRepository repository;
    private final Duration lifetime;

    /** 会话生命周期开启后用于判断会话账本是否已软删除；测试可缺省。 */
    @Autowired(required = false)
    private ISessionLedgerRepository sessionLedgerRepository;

    /** 统一删除判断入口；缺失时退回仓储检查，保证手工构造仍可用。 */
    @Autowired(required = false)
    private SessionLifecycleService sessionLifecycleService;

    @Value("${session.lifecycle.enabled:false}")
    private boolean sessionLifecycleEnabled;

    public ConversationFileSessionService(ConversationFileRepository repository,
                                          @Value("${conversation.files.session-lifetime-days:30}") long lifetimeDays) {
        if (lifetimeDays < 1 || lifetimeDays > 365) throw new IllegalArgumentException("文件会话有效期无效");
        this.repository = repository;
        this.lifetime = Duration.ofDays(lifetimeDays);
    }

    /** 签发独立于 Run 的会话 ID，使用户可以先上传、后发送任务。 */
    public IssuedSession create() {
        AuthenticatedUser user = UserRequestContext.require();
        String sessionId = UUID.randomUUID().toString();
        Instant now = Instant.now();
        Instant expiresAt = now.plus(lifetime);
        // 旧表仍要求 token_hash 非空；字段仅保留兼容，不再参与访问判断。
        repository.createSession(new ConversationFileSession(
                sessionId, "0".repeat(64), now, expiresAt, user.getUserId()));
        return new IssuedSession(sessionId);
    }

    /** 会话存在且属于当前用户；空归属为历史数据，仅管理员可访问。 */
    public void requireAccess(String sessionId) {
        if (sessionId == null || sessionId.isBlank()) {
            throw new ConversationFileAccessException("FILE_SESSION_FORBIDDEN");
        }
        AuthenticatedUser user = UserRequestContext.require();
        ConversationFileSession session = (sessionLifecycleEnabled
                ? repository.findSessionWithLifecycle(sessionId)
                : repository.findSession(sessionId))
                .orElseThrow(() -> new ConversationFileAccessException("FILE_SESSION_FORBIDDEN"));
        if (sessionLifecycleEnabled && session.deletedAt() != null) {
            // 已删除会话统一按不存在处理，避免暴露「删除过但仍有文件」的存在性。
            throw new ResourceAccessDeniedException("RESOURCE_NOT_FOUND", "会话不存在或已被删除");
        }
        if (!OwnershipPolicy.canAccess(user.getUserId(), user.getRole(), session.userId())) {
            throw new ConversationFileAccessException("FILE_SESSION_FORBIDDEN");
        }
    }

    /** 新文件会话须存在；没有文件会话记录的旧纯文本 Run 仍可发送，但已删除会话一律拒绝。 */
    public void requireForRun(String sessionId, boolean hasFiles) {
        if (sessionLifecycleEnabled && sessionDeleted(sessionId)) {
            throw new ResourceAccessDeniedException("RESOURCE_NOT_FOUND", "会话不存在或已被删除");
        }
        if (hasFiles || repository.findSession(sessionId).isPresent()) requireAccess(sessionId);
    }

    private boolean sessionDeleted(String sessionId) {
        if (!sessionLifecycleEnabled || sessionId == null || sessionId.isBlank()) {
            return false;
        }
        if (sessionLifecycleService != null) {
            return sessionLifecycleService.isDeleted(sessionId);
        }
        if (sessionLedgerRepository == null) {
            return false;
        }
        return sessionLedgerRepository.findLifecycleBySessionId(sessionId)
                .map(session -> session.getDeletedAt() != null)
                .orElse(false);
    }

    public record IssuedSession(String sessionId) {
    }
}
