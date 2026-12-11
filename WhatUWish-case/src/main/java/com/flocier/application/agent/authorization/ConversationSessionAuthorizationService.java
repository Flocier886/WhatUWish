package com.flocier.application.agent.authorization;

import com.flocier.domain.agent.file.ConversationFileRepository;
import com.flocier.domain.agent.file.ConversationFileSession;
import com.flocier.domain.agent.ledger.adapter.repository.ISessionLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.SessionLedgerEntity;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.OwnershipPolicy;
import com.flocier.types.auth.exception.AuthenticationException;
import com.flocier.types.auth.exception.AuthorizationException;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import java.util.Optional;

/**
 * Run 启动前的会话访问授权。
 *
 * <p>交互入口（提交新 Run、续跑）必须在建立 SSE 与派发执行前完成归属校验，
 * 不能让未知 / 他人 / 已删除会话先拿到 200 流再在落账阶段失败。归属规则与历史读取一致：
 * 本人放行、升级前空归属仅管理员、他人一律按不存在处理；已归档会话只读。</p>
 *
 * <p>会话可能只有文件会话记录（首次 Run 尚未写 session_ledger），此时以文件会话的
 * 归属与删除状态为准；两者都不存在表示未知会话。</p>
 */
@Service
public class ConversationSessionAuthorizationService {

    private static final String NOT_FOUND_MESSAGE = "会话不存在或已被删除";

    private final ISessionLedgerRepository sessionLedgerRepository;
    private final ConversationFileRepository fileSessionRepository;
    private final boolean lifecycleEnabled;

    public ConversationSessionAuthorizationService(
            ISessionLedgerRepository sessionLedgerRepository,
            ConversationFileRepository fileSessionRepository,
            @Value("${session.lifecycle.enabled:false}") boolean lifecycleEnabled) {
        this.sessionLedgerRepository = sessionLedgerRepository;
        this.fileSessionRepository = fileSessionRepository;
        this.lifecycleEnabled = lifecycleEnabled;
    }

    /**
     * 提交新 Run 前校验会话归属与可交互性。
     *
     * @throws AuthenticationException       当前请求没有认证身份
     * @throws ResourceAccessDeniedException 未知 / 他人 / 已删除会话（统一 404）
     * @throws AuthorizationException        已归档只读会话（403）
     */
    public void requireRunStartAccess(String sessionId, AuthenticatedUser user) {
        SessionLedgerEntity session = requireVisibleSession(sessionId, user);
        if (lifecycleEnabled && session != null && Boolean.TRUE.equals(session.getArchived())) {
            // 归档会话在前端是只读详情页；继续对话会绕过“只读”语义。
            throw new AuthorizationException("SESSION_ARCHIVED", "会话已归档，仅可查看，不能继续对话");
        }
    }

    /**
     * 只读接入（跟随流、历史回放等）的会话归属校验。
     *
     * <p>与启动 Run 共用存在性 / 归属规则，但不拒绝已归档会话：只读跟随不改变会话内容。
     * 跨用户、未知、已删除统一 {@link ResourceAccessDeniedException}（404）。</p>
     */
    public void requireSessionAccess(String sessionId, AuthenticatedUser user) {
        requireVisibleSession(sessionId, user);
    }

    private SessionLedgerEntity requireVisibleSession(String sessionId, AuthenticatedUser user) {
        if (user == null || !StringUtils.hasText(user.getUserId())) {
            throw new AuthenticationException("UNAUTHENTICATED", "当前请求缺少认证身份");
        }
        if (!StringUtils.hasText(sessionId)) {
            throw notFound();
        }
        Optional<SessionLedgerEntity> session = lifecycleEnabled
                ? sessionLedgerRepository.findLifecycleBySessionId(sessionId)
                : sessionLedgerRepository.findBySessionId(sessionId);
        if (session.isPresent()) {
            requireVisible(session.get(), user);
            return session.get();
        }
        // 首次 Run 只签发了文件会话；会话账本要到落账阶段才创建。
        ConversationFileSession fileSession = (lifecycleEnabled
                ? fileSessionRepository.findSessionWithLifecycle(sessionId)
                : fileSessionRepository.findSession(sessionId))
                .orElseThrow(this::notFound);
        if (lifecycleEnabled && fileSession.deletedAt() != null) {
            throw notFound();
        }
        if (!OwnershipPolicy.canAccess(user.getUserId(), user.getRole(), fileSession.userId())) {
            throw notFound();
        }
        return null;
    }

    private void requireVisible(SessionLedgerEntity session, AuthenticatedUser user) {
        if (lifecycleEnabled && session.getDeletedAt() != null) {
            throw notFound();
        }
        if (!OwnershipPolicy.canAccess(user.getUserId(), user.getRole(), session.getUserId())) {
            throw notFound();
        }
    }

    private ResourceAccessDeniedException notFound() {
        return new ResourceAccessDeniedException("RESOURCE_NOT_FOUND", NOT_FOUND_MESSAGE);
    }
}
