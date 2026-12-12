package com.flocier.application.agent.artifact.library;

import com.flocier.application.agent.library.LibraryCursor;
import com.flocier.domain.agent.artifact.content.ArtifactContentLocator;
import com.flocier.domain.agent.artifact.content.ArtifactContentStore;
import com.flocier.domain.agent.artifact.content.ArtifactDeliveryFileMapper;
import com.flocier.domain.agent.artifact.content.ArtifactOwnership;
import com.flocier.domain.agent.artifact.content.ArtifactStoredContent;
import com.flocier.domain.agent.artifact.library.ArtifactLibraryQuery;
import com.flocier.domain.agent.artifact.library.ArtifactLibraryRepository;
import com.flocier.domain.agent.artifact.version.ArtifactVersionHistory;
import com.flocier.domain.agent.artifact.view.ArtifactViewFactory;
import com.flocier.domain.agent.artifact.view.ArtifactViewV1;
import com.flocier.domain.agent.file.ConversationFileRepository;
import com.flocier.domain.agent.ledger.adapter.repository.IArtifactLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.IRunLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.ISessionLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.types.artifact.exception.ArtifactContentStoreException;
import com.flocier.types.artifact.model.ArtifactAccessState;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.OwnershipPolicy;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.exception.AuthorizationException;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import com.flocier.types.exception.BadRequestException;
import org.apache.commons.lang3.StringUtils;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.List;

/**
 * 全局产物库应用服务：跨会话列表、按 artifactId 详情与幂等软删除。
 *
 * <p>只返回交付型产物；非归属、已删除、非交付型统一 404，不泄露存在性。
 * 响应只包含 ArtifactViewV1，不携带 storageKey/storageRef/直链。</p>
 */
@Service
public class ArtifactLibraryService {

    private static final int DEFAULT_LIMIT = 20;
    private static final int MAX_LIMIT = 50;

    private final ArtifactLibraryRepository libraryRepository;
    private final IArtifactLedgerRepository artifactLedgerRepository;
    private final IRunLedgerRepository runLedgerRepository;
    private final ISessionLedgerRepository sessionLedgerRepository;
    private final ConversationFileRepository conversationFileRepository;
    private final ArtifactContentStore artifactContentStore;
    private final boolean lifecycleEnabled;

    public ArtifactLibraryService(ArtifactLibraryRepository libraryRepository,
                                  IArtifactLedgerRepository artifactLedgerRepository,
                                  IRunLedgerRepository runLedgerRepository,
                                  ISessionLedgerRepository sessionLedgerRepository,
                                  ConversationFileRepository conversationFileRepository,
                                  ArtifactContentStore artifactContentStore,
                                  @Value("${session.lifecycle.enabled:false}") boolean lifecycleEnabled) {
        this.libraryRepository = libraryRepository;
        this.artifactLedgerRepository = artifactLedgerRepository;
        this.runLedgerRepository = runLedgerRepository;
        this.sessionLedgerRepository = sessionLedgerRepository;
        this.conversationFileRepository = conversationFileRepository;
        this.artifactContentStore = artifactContentStore;
        this.lifecycleEnabled = lifecycleEnabled;
    }

    public ArtifactLibraryPage list(String cursor, String limit, String type, String sessionId, String query) {
        AuthenticatedUser user = UserRequestContext.require();
        int pageSize = parseLimit(limit);
        LibraryCursor.Cursor decoded = LibraryCursor.decode(cursor);
        String normalizedSession = StringUtils.trimToNull(sessionId);
        if (normalizedSession != null) {
            requireSessionOwned(user, normalizedSession);
        }
        ArtifactLibraryQuery condition = new ArtifactLibraryQuery(user.getUserId(), user.getRole().isAdmin(),
                StringUtils.trimToNull(type), normalizedSession, StringUtils.trimToNull(query),
                decoded == null ? null : decoded.at(), decoded == null ? null : decoded.id(),
                pageSize + 1, lifecycleEnabled);
        List<ArtifactLedgerEntity> rows = libraryRepository.findPage(condition);
        boolean hasMore = rows.size() > pageSize;
        List<ArtifactLedgerEntity> page = hasMore ? rows.subList(0, pageSize) : rows;
        List<ArtifactViewV1> items = page.stream().map(this::view).toList();
        String nextCursor = hasMore && !page.isEmpty()
                ? LibraryCursor.encode(page.get(page.size() - 1).getCreatedAt(),
                        page.get(page.size() - 1).getArtifactId())
                : null;
        return new ArtifactLibraryPage(items, nextCursor);
    }

    public ArtifactViewV1 detail(String artifactId) {
        AuthenticatedUser user = UserRequestContext.require();
        ArtifactLedgerEntity artifact = requireReadable(artifactId, user);
        return view(artifact);
    }

    /** 幂等软删除：已删除记录再次删除仍返回成功，只要归属仍可判定。 */
    public void delete(String artifactId) {
        AuthenticatedUser user = UserRequestContext.require();
        ArtifactLedgerEntity artifact = artifactLedgerRepository.findByArtifactId(artifactId)
                .orElseThrow(ArtifactLibraryService::notFound);
        boolean deleted = Integer.valueOf(1).equals(artifact.getDeleted());
        if (!deleted) {
            if (!deliverable(artifact) || ArtifactOwnership.sessionDeleted(artifact, runLedgerRepository,
                    sessionLedgerRepository, lifecycleEnabled)) {
                throw notFound();
            }
        }
        String owner = ArtifactOwnership.ownerUserId(artifact, runLedgerRepository, sessionLedgerRepository,
                conversationFileRepository);
        if (!OwnershipPolicy.canAccess(user.getUserId(), user.getRole(), owner)) {
            throw notFound();
        }
        if (!deleted) {
            libraryRepository.softDelete(artifactId, Instant.now());
        }
    }

    private ArtifactLedgerEntity requireReadable(String artifactId, AuthenticatedUser user) {
        ArtifactLedgerEntity artifact = artifactLedgerRepository.findByArtifactId(artifactId)
                .orElseThrow(ArtifactLibraryService::notFound);
        if (Integer.valueOf(1).equals(artifact.getDeleted()) || !deliverable(artifact)
                || ArtifactOwnership.sessionDeleted(artifact, runLedgerRepository, sessionLedgerRepository,
                        lifecycleEnabled)) {
            throw notFound();
        }
        String owner = ArtifactOwnership.ownerUserId(artifact, runLedgerRepository, sessionLedgerRepository,
                conversationFileRepository);
        if (!OwnershipPolicy.canAccess(user.getUserId(), user.getRole(), owner)) {
            throw notFound();
        }
        return artifact;
    }

    /** 列表与详情共用同一投影；内容不可读时降级为 UNAVAILABLE，不泄露定位信息。 */
    private ArtifactViewV1 view(ArtifactLedgerEntity artifact) {
        ArtifactAccessState state = ArtifactAccessState.UNAVAILABLE;
        Long size = null;
        ArtifactContentLocator locator = new ArtifactContentLocator(artifact.getStorageType(),
                artifact.getStorageKey(), artifact.getStorageRef());
        if (!locator.isEmpty()) {
            try {
                ArtifactStoredContent stored = artifactContentStore.inspect(locator);
                state = ArtifactAccessState.AVAILABLE;
                size = stored.getSize();
            } catch (ArtifactContentStoreException ignored) {
                state = ArtifactAccessState.UNAVAILABLE;
            }
        }
        String reference = StringUtils.firstNonBlank(artifact.getSourceId(), artifact.getArtifactId());
        ArtifactViewV1 view = ArtifactViewFactory.fromLive(artifact,
                ArtifactDeliveryFileMapper.fromLedger(artifact, state, size,
                        state == ArtifactAccessState.AVAILABLE), reference, runTask(artifact.getRunId()));
        // T-20261212-145：详情/列表带上版本读模型；旧产物无历史时为 1，不影响既有字段。
        return ArtifactViewFactory.withVersionHistory(view, ArtifactVersionHistory.from(artifact));
    }

    /** 产物溯源只读该产物 Run 的原始任务，缺失时保持 null。 */
    private String runTask(String runId) {
        if (StringUtils.isBlank(runId)) {
            return null;
        }
        try {
            return runLedgerRepository.findByRunId(runId)
                    .map(RunLedgerEntity::getQueryText).orElse(null);
        } catch (RuntimeException ignored) {
            return null;
        }
    }

    private void requireSessionOwned(AuthenticatedUser user, String sessionId) {
        boolean exists = sessionLedgerRepository.findBySessionId(sessionId).isPresent()
                || conversationFileRepository.findSession(sessionId).isPresent();
        String owner = ArtifactOwnership.ownerOfSession(sessionId, sessionLedgerRepository,
                conversationFileRepository);
        if (!exists || !OwnershipPolicy.canAccess(user.getUserId(), user.getRole(), owner)) {
            throw new AuthorizationException("ARTIFACT_SESSION_FORBIDDEN", "无权访问该会话");
        }
    }

    private boolean deliverable(ArtifactLedgerEntity artifact) {
        return artifact != null
                && "visible".equalsIgnoreCase(artifact.getVisibility())
                && "output".equalsIgnoreCase(artifact.getArtifactRole())
                && !"llm_response".equalsIgnoreCase(artifact.getArtifactType())
                && !"tool_result".equalsIgnoreCase(artifact.getArtifactType())
                && !"inline_summary".equalsIgnoreCase(artifact.getStorageType());
    }

    private int parseLimit(String raw) {
        if (StringUtils.isBlank(raw)) {
            return DEFAULT_LIMIT;
        }
        try {
            int value = Integer.parseInt(raw.trim());
            if (value < 1 || value > MAX_LIMIT) {
                throw invalidLimit();
            }
            return value;
        } catch (NumberFormatException failure) {
            throw invalidLimit();
        }
    }

    private static BadRequestException invalidLimit() {
        return new BadRequestException("INVALID_LIMIT", "分页大小无效");
    }

    private static ResourceAccessDeniedException notFound() {
        return new ResourceAccessDeniedException("ARTIFACT_NOT_FOUND", "产物不存在或已被删除");
    }
}
