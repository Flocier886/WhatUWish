package com.flocier.application.agent.runtimeevent.history;

import com.flocier.application.agent.runtimeevent.history.dto.DeleteSessionResultDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeSessionSummaryDTO;
import com.flocier.application.agent.runtimeevent.history.dto.SessionUpdateCommand;
import com.flocier.domain.agent.file.ConversationFileRecord;
import com.flocier.domain.agent.file.ConversationFileRepository;
import com.flocier.domain.agent.ledger.adapter.repository.IArtifactLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.IRunLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.ISessionLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.SessionLedgerEntity;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.OwnershipPolicy;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import com.flocier.types.exception.BadRequestException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

/**
 * 会话生命周期（改名/置顶/归档/软删除）。
 *
 * <p>只在 {@code session.lifecycle.enabled=true} 且迁移 SQL 已执行后可用；跨用户与已删除
 * 会话统一按不存在处理。删除在同一事务内标记 session_ledger 与 conversation_file_session，
 * 不物理删除对象存储内容。</p>
 */
@Service
public class SessionLifecycleService {

    private static final int MAX_TITLE_LENGTH = 80;

    private final ISessionLedgerRepository sessions;
    private final IRunLedgerRepository runs;
    private final IArtifactLedgerRepository artifacts;
    private final ConversationFileRepository files;
    private final boolean enabled;

    public SessionLifecycleService(ISessionLedgerRepository sessions, IRunLedgerRepository runs,
                                   IArtifactLedgerRepository artifacts, ConversationFileRepository files,
                                   @Value("${session.lifecycle.enabled:false}") boolean enabled) {
        this.sessions = sessions;
        this.runs = runs;
        this.artifacts = artifacts;
        this.files = files;
        this.enabled = enabled;
    }

    public boolean isEnabled() {
        return enabled;
    }

    /** PATCH：至少一个字段；title trim 后 1–80；不修改 last_active_at。 */
    public RuntimeSessionSummaryDTO update(String sessionId, SessionUpdateCommand command) {
        requireEnabled();
        if (command == null || command.isEmpty()) {
            throw new BadRequestException("400", "至少提供一个会话字段");
        }
        String title = null;
        if (command.title() != null) {
            title = command.title().trim();
            if (title.isEmpty() || title.length() > MAX_TITLE_LENGTH) {
                throw new BadRequestException("400", "会话标题需为 1-80 个字符");
            }
        }
        SessionLedgerEntity session = requireOwned(sessionId)
                .orElseThrow(() -> notFound());
        if (session.getDeletedAt() != null) {
            throw notFound();
        }
        if (title != null) {
            session.setTitle(title);
        }
        if (command.pinned() != null) {
            session.setPinned(command.pinned());
        }
        if (command.archived() != null) {
            session.setArchived(command.archived());
        }
        session.setUpdatedAt(Instant.now());
        sessions.updateLifecycle(session);
        return RuntimeSessionSummaryMapper.toSummary(session);
    }

    /** DELETE：本人重复删除返回 deleted=false；跨用户/不存在 404。 */
    @Transactional
    public DeleteSessionResultDTO delete(String sessionId) {
        requireEnabled();
        SessionLedgerEntity session = requireOwned(sessionId)
                .orElseThrow(() -> notFound());
        if (session.getDeletedAt() != null) {
            return new DeleteSessionResultDTO(sessionId, false, 0, 0, 0);
        }
        List<RunLedgerEntity> sessionRuns = runs.findBySessionId(sessionId, Integer.MAX_VALUE);
        int runCount = sessionRuns == null ? 0 : sessionRuns.size();
        List<String> runIds = sessionRuns == null ? List.of()
                : sessionRuns.stream().map(RunLedgerEntity::getRunId).filter(StringUtils::hasText).toList();
        int artifactCount = runIds.isEmpty() ? 0 : artifacts.findByRunIds(runIds).size();
        int fileCount = (int) files.listFiles(sessionId).stream()
                .filter(this::visibleFile)
                .count();

        Instant now = Instant.now();
        session.setDeletedAt(now);
        session.setUpdatedAt(now);
        sessions.updateLifecycle(session);
        files.markSessionDeleted(sessionId, now);
        return new DeleteSessionResultDTO(sessionId, true, runCount, fileCount, artifactCount);
    }

    /** 会话是否已软删除；开关关闭或会话不存在时返回 false。 */
    public boolean isDeleted(String sessionId) {
        if (!enabled || !StringUtils.hasText(sessionId)) {
            return false;
        }
        return sessions.findLifecycleBySessionId(sessionId)
                .map(session -> session.getDeletedAt() != null)
                .orElse(false);
    }

    private Optional<SessionLedgerEntity> requireOwned(String sessionId) {
        if (!StringUtils.hasText(sessionId)) {
            return Optional.empty();
        }
        AuthenticatedUser viewer = UserRequestContext.require();
        return sessions.findLifecycleBySessionId(sessionId)
                .filter(session -> OwnershipPolicy.canAccess(viewer.getUserId(), viewer.getRole(),
                        session.getUserId()));
    }

    private boolean visibleFile(ConversationFileRecord file) {
        return file != null && file.removedAt() == null;
    }

    private void requireEnabled() {
        if (!enabled) {
            throw new IllegalStateException("会话管理尚未启用");
        }
    }

    private ResourceAccessDeniedException notFound() {
        return new ResourceAccessDeniedException("RESOURCE_NOT_FOUND", "会话不存在或已被删除");
    }
}
