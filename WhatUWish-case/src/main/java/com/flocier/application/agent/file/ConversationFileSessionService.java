package com.flocier.application.agent.file;

import com.flocier.types.file.exception.ConversationFileAccessException;

import com.flocier.domain.agent.runtime.file.ConversationFileRepository;
import com.flocier.domain.agent.runtime.file.ConversationFileSession;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.OwnershipPolicy;
import com.flocier.types.auth.UserRequestContext;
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
        ConversationFileSession session = repository.findSession(sessionId)
                .orElseThrow(() -> new ConversationFileAccessException("FILE_SESSION_FORBIDDEN"));
        if (!OwnershipPolicy.canAccess(user.getUserId(), user.getRole(), session.userId())) {
            throw new ConversationFileAccessException("FILE_SESSION_FORBIDDEN");
        }
    }

    /** 新文件会话须存在；没有文件会话记录的旧纯文本 Run 仍可发送。 */
    public void requireForRun(String sessionId, boolean hasFiles) {
        if (hasFiles || repository.findSession(sessionId).isPresent()) requireAccess(sessionId);
    }

    public record IssuedSession(String sessionId) {
    }
}
