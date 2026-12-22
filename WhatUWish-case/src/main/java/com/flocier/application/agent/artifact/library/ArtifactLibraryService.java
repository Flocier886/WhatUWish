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
import com.flocier.domain.agent.ledger.adapter.repository.IToolInvocationLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.ToolInvocationLedgerEntity;
import com.flocier.domain.agent.ledger.service.LedgerFactService;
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
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * 全局产物库应用服务：跨会话列表、按 artifactId 详情、幂等软删除与批量软删除。
 *
 * <p>只返回交付型产物；非归属、已删除、非交付型统一 404，不泄露存在性。
 * 响应只包含 ArtifactViewV1，不携带 storageKey/storageRef/直链。
 * primary 为只读投影：只读取 Run 完成态落盘的权威主交付（旧 Run 回退到首个可交付产物）；
 * 无法判定时保持 null，不伪造。</p>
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
    private final IToolInvocationLedgerRepository toolInvocationLedgerRepository;
    private final ArtifactContentStore artifactContentStore;
    private final boolean lifecycleEnabled;

    public ArtifactLibraryService(ArtifactLibraryRepository libraryRepository,
                                  IArtifactLedgerRepository artifactLedgerRepository,
                                  IRunLedgerRepository runLedgerRepository,
                                  ISessionLedgerRepository sessionLedgerRepository,
                                  ConversationFileRepository conversationFileRepository,
                                  IToolInvocationLedgerRepository toolInvocationLedgerRepository,
                                  ArtifactContentStore artifactContentStore,
                                  @Value("${session.lifecycle.enabled:false}") boolean lifecycleEnabled) {
        this.libraryRepository = libraryRepository;
        this.artifactLedgerRepository = artifactLedgerRepository;
        this.runLedgerRepository = runLedgerRepository;
        this.sessionLedgerRepository = sessionLedgerRepository;
        this.conversationFileRepository = conversationFileRepository;
        this.toolInvocationLedgerRepository = toolInvocationLedgerRepository;
        this.artifactContentStore = artifactContentStore;
        this.lifecycleEnabled = lifecycleEnabled;
    }

    public ArtifactLibraryPage list(String cursor, String limit, String type, String sessionId, String query) {
        return list(cursor, limit, type, sessionId, query, null);
    }

    /**
     * @param createdAfter ISO-8601 instant/date 下界（含边界）；空值表示不按时间过滤。
     *                     非法输入按现有 400 风格返回 INVALID_CREATED_AFTER。
     */
    public ArtifactLibraryPage list(String cursor, String limit, String type, String sessionId, String query,
                                    String createdAfter) {
        AuthenticatedUser user = UserRequestContext.require();
        int pageSize = parseLimit(limit);
        Instant normalizedCreatedAfter = parseCreatedAfter(createdAfter);
        LibraryCursor.Cursor decoded = LibraryCursor.decode(cursor);
        String normalizedSession = StringUtils.trimToNull(sessionId);
        if (normalizedSession != null) {
            requireSessionOwned(user, normalizedSession);
        }
        ArtifactLibraryQuery condition = new ArtifactLibraryQuery(user.getUserId(), user.getRole().isAdmin(),
                StringUtils.trimToNull(type), normalizedSession, StringUtils.trimToNull(query),
                normalizedCreatedAfter,
                decoded == null ? null : decoded.at(), decoded == null ? null : decoded.id(),
                pageSize + 1, lifecycleEnabled);
        List<ArtifactLedgerEntity> rows = libraryRepository.findPage(condition);
        boolean hasMore = rows.size() > pageSize;
        List<ArtifactLedgerEntity> page = hasMore ? rows.subList(0, pageSize) : rows;
        Map<String, RunProjection> runCache = new HashMap<>();
        Map<String, Map<String, Integer>> stepCache = new HashMap<>();
        List<ArtifactViewV1> items = page.stream()
                .map(artifact -> view(artifact, runCache, stepCache)).toList();
        String nextCursor = hasMore && !page.isEmpty()
                ? LibraryCursor.encode(page.get(page.size() - 1).getCreatedAt(),
                        page.get(page.size() - 1).getArtifactId())
                : null;
        return new ArtifactLibraryPage(items, nextCursor);
    }

    public ArtifactViewV1 detail(String artifactId) {
        AuthenticatedUser user = UserRequestContext.require();
        ArtifactLedgerEntity artifact = requireReadable(artifactId, user);
        return view(artifact, new HashMap<>(), new HashMap<>());
    }

    /** 幂等软删除：已删除记录再次删除仍返回成功，只要归属仍可判定。 */
    public void delete(String artifactId) {
        deleteForUser(artifactId, UserRequestContext.require());
    }

    /**
     * 批量软删除：逐项校验归属并返回稳定状态。
     *
     * <p>非归属/不存在/不可交付统一 NOT_FOUND，不泄露存在性；单项失败不阻断其余项。
     * 已软删且归属可判定的重复项按幂等成功计为 DELETED。</p>
     */
    public ArtifactBatchDeleteResult deleteBatch(List<String> artifactIds) {
        AuthenticatedUser user = UserRequestContext.require();
        List<String> ids = ArtifactBatchPolicy.normalize(artifactIds);
        List<ArtifactBatchDeleteResult.Item> items = new ArrayList<>(ids.size());
        int deleted = 0;
        for (String id : ids) {
            try {
                deleteForUser(id, user);
                deleted++;
                items.add(new ArtifactBatchDeleteResult.Item(id, ArtifactBatchDeleteResult.STATUS_DELETED));
            } catch (ResourceAccessDeniedException notFound) {
                items.add(new ArtifactBatchDeleteResult.Item(id, ArtifactBatchDeleteResult.STATUS_NOT_FOUND));
            }
        }
        return new ArtifactBatchDeleteResult(ids.size(), deleted, ids.size() - deleted, List.copyOf(items));
    }

    /**
     * 批量下载前按请求顺序解析全部可读产物；任一条目不存在/无权即整体 404（不返回部分包）。
     */
    public List<ArtifactLedgerEntity> requireReadableInOrder(List<String> artifactIds) {
        AuthenticatedUser user = UserRequestContext.require();
        List<String> ids = ArtifactBatchPolicy.normalize(artifactIds);
        List<ArtifactLedgerEntity> result = new ArrayList<>(ids.size());
        for (String id : ids) {
            result.add(requireReadable(id, user));
        }
        return List.copyOf(result);
    }

    private void deleteForUser(String artifactId, AuthenticatedUser user) {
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
    private ArtifactViewV1 view(ArtifactLedgerEntity artifact, Map<String, RunProjection> runCache,
                                Map<String, Map<String, Integer>> stepCache) {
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
        RunProjection run = runProjection(artifact.getRunId(), runCache);
        ArtifactViewV1 view = ArtifactViewFactory.fromLive(artifact,
                ArtifactDeliveryFileMapper.fromLedger(artifact, state, size,
                        state == ArtifactAccessState.AVAILABLE), reference, run.task(),
                stepNo(artifact, stepCache), run.primaryFor(artifact.getArtifactId()));
        // T-20261212-145：详情/列表带上版本读模型；旧产物无历史时为 1，不影响既有字段。
        return ArtifactViewFactory.withVersionHistory(view, ArtifactVersionHistory.from(artifact));
    }

    /** 产物溯源只读该产物 Run 的原始任务与完成态主交付；缺失或读取失败保持 null。 */
    private RunProjection runProjection(String runId, Map<String, RunProjection> cache) {
        String key = StringUtils.defaultString(runId);
        if (cache.containsKey(key)) {
            return cache.get(key);
        }
        RunProjection projection = loadRunProjection(runId);
        cache.put(key, projection);
        return projection;
    }

    private RunProjection loadRunProjection(String runId) {
        if (StringUtils.isBlank(runId)) {
            return RunProjection.unresolved(null);
        }
        try {
            RunLedgerEntity run = runLedgerRepository.findByRunId(runId).orElse(null);
            if (run == null) {
                return RunProjection.unresolved(null);
            }
            String task = run.getQueryText();
            if (!isCompleted(run)) {
                return RunProjection.unresolved(task);
            }
            String primary = extString(run.getExt(), LedgerFactService.PRIMARY_ARTIFACT_ID_ATTRIBUTE);
            if (StringUtils.isBlank(primary)) {
                // 旧 Run 未落盘权威主交付时与回放同口径：首个可交付产物。
                primary = firstDeliverableArtifactId(runId);
            }
            return new RunProjection(task, true, StringUtils.trimToNull(primary));
        } catch (RuntimeException ignored) {
            return RunProjection.unresolved(null);
        }
    }

    private String firstDeliverableArtifactId(String runId) {
        try {
            return artifactLedgerRepository.findByRunId(runId).stream()
                    .filter(this::deliverable)
                    .min(Comparator.comparing(ArtifactLedgerEntity::getCreatedAt,
                                    Comparator.nullsLast(Comparator.naturalOrder()))
                            .thenComparing(ArtifactLedgerEntity::getArtifactId,
                                    Comparator.nullsLast(Comparator.naturalOrder())))
                    .map(ArtifactLedgerEntity::getArtifactId)
                    .orElse(null);
        } catch (RuntimeException ignored) {
            return null;
        }
    }

    private boolean isCompleted(RunLedgerEntity run) {
        return run != null && ("COMPLETED".equalsIgnoreCase(run.getStatus())
                || "SUCCESS".equalsIgnoreCase(run.getStatus()));
    }

    private String extString(Map<String, Object> ext, String key) {
        if (ext == null) {
            return null;
        }
        Object value = ext.get(key);
        return value == null ? null : StringUtils.trimToNull(String.valueOf(value));
    }

    /** stepNo 只取自持久化工具调用事实；按 Run 批量缓存工具索引，缺失或读取失败为 null。 */
    private Integer stepNo(ArtifactLedgerEntity artifact, Map<String, Map<String, Integer>> cache) {
        if (artifact == null || toolInvocationLedgerRepository == null
                || StringUtils.isBlank(artifact.getToolInvocationId())
                || StringUtils.isBlank(artifact.getRunId())) {
            return null;
        }
        String runId = artifact.getRunId();
        Map<String, Integer> byTool = cache.get(runId);
        if (byTool == null) {
            byTool = loadToolStepIndex(runId);
            cache.put(runId, byTool);
        }
        return byTool.get(artifact.getToolInvocationId());
    }

    private Map<String, Integer> loadToolStepIndex(String runId) {
        Map<String, Integer> index = new HashMap<>();
        try {
            for (ToolInvocationLedgerEntity item : toolInvocationLedgerRepository.findByRunId(runId)) {
                if (item == null || StringUtils.isBlank(item.getToolInvocationId()) || item.getStepNo() == null) {
                    continue;
                }
                index.putIfAbsent(item.getToolInvocationId(), item.getStepNo());
            }
        } catch (RuntimeException ignored) {
            // 读取失败时按未知处理，避免因溯源字段拖垮产物库列表/详情。
        }
        return index;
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

    /** 接受完整 instant（带偏移/Z）或仅日期（按 UTC 当日 00:00 起算）。 */
    private Instant parseCreatedAfter(String raw) {
        if (StringUtils.isBlank(raw)) {
            return null;
        }
        String value = raw.trim();
        try {
            return Instant.parse(value);
        } catch (DateTimeParseException ignored) {
            // 继续尝试其他 ISO-8601 形态。
        }
        try {
            return OffsetDateTime.parse(value).toInstant();
        } catch (DateTimeParseException ignored) {
            // 继续尝试其他 ISO-8601 形态。
        }
        try {
            return LocalDateTime.parse(value).toInstant(ZoneOffset.UTC);
        } catch (DateTimeParseException ignored) {
            // 继续尝试其他 ISO-8601 形态。
        }
        try {
            return LocalDate.parse(value).atStartOfDay(ZoneOffset.UTC).toInstant();
        } catch (DateTimeParseException ignored) {
            // 全部形态失败后统一 400。
        }
        throw new BadRequestException("INVALID_CREATED_AFTER", "时间筛选参数无效");
    }

    private static ResourceAccessDeniedException notFound() {
        return new ResourceAccessDeniedException("ARTIFACT_NOT_FOUND", "产物不存在或已被删除");
    }

    /**
     * 单个 Run 的只读投影：task 始终可读；primary 仅在完成态可判定。
     * 非完成态或主交付未知时 {@link #primaryFor(String)} 返回 null。
     */
    private record RunProjection(String task, boolean primaryResolved, String primaryArtifactId) {

        static RunProjection unresolved(String task) {
            return new RunProjection(task, false, null);
        }

        Boolean primaryFor(String artifactId) {
            if (!primaryResolved || StringUtils.isBlank(primaryArtifactId) || StringUtils.isBlank(artifactId)) {
                return null;
            }
            return Boolean.valueOf(primaryArtifactId.equals(artifactId));
        }
    }
}
