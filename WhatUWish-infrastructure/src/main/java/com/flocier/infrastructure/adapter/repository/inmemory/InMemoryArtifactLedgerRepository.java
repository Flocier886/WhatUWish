package com.flocier.infrastructure.adapter.repository.inmemory;

import com.flocier.domain.agent.artifact.content.ArtifactOwnership;
import com.flocier.domain.agent.artifact.library.ArtifactContentCleanup;
import com.flocier.domain.agent.artifact.library.ArtifactLibraryQuery;
import com.flocier.domain.agent.artifact.library.ArtifactLibraryRepository;
import com.flocier.domain.agent.file.ConversationFileRepository;
import com.flocier.domain.agent.ledger.adapter.repository.IArtifactLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.IRunLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.ISessionLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.types.auth.OwnershipPolicy;
import com.flocier.types.auth.UserRole;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Repository;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArrayList;

@Repository
@ConditionalOnProperty(prefix = "ledger.persistence", name = "type", havingValue = "memory", matchIfMissing = true)
public class InMemoryArtifactLedgerRepository implements IArtifactLedgerRepository, ArtifactLibraryRepository {

    private final CopyOnWriteArrayList<ArtifactLedgerEntity> storage = new CopyOnWriteArrayList<>();
    private final IRunLedgerRepository runLedgerRepository;
    private final ISessionLedgerRepository sessionLedgerRepository;
    private final ConversationFileRepository conversationFileRepository;

    /** 仅用于不涉及库查询的既有单测构造；库查询在缺少归属依赖时按空归属处理。 */
    public InMemoryArtifactLedgerRepository() {
        this(null, null, null);
    }

    @Autowired
    public InMemoryArtifactLedgerRepository(IRunLedgerRepository runLedgerRepository,
                                            ISessionLedgerRepository sessionLedgerRepository,
                                            ConversationFileRepository conversationFileRepository) {
        this.runLedgerRepository = runLedgerRepository;
        this.sessionLedgerRepository = sessionLedgerRepository;
        this.conversationFileRepository = conversationFileRepository;
    }

    @Override
    public void save(ArtifactLedgerEntity entity) {
        storage.add(entity);
    }

    @Override
    public synchronized boolean updateArtifact(ArtifactLedgerEntity entity, String expectedFileHash) {
        if (entity == null || entity.getArtifactId() == null || entity.getArtifactId().isBlank()) {
            return false;
        }
        Optional<ArtifactLedgerEntity> currentOptional = findByArtifactId(entity.getArtifactId());
        if (currentOptional.isEmpty()) {
            return false;
        }
        ArtifactLedgerEntity current = currentOptional.get();
        if (Integer.valueOf(1).equals(current.getDeleted())
                || !java.util.Objects.equals(current.getFileHash(), expectedFileHash)) {
            return false;
        }
        // 只更新版本可变字段；artifact_id/run/session/request/trace/idempotency_key/create_time/deleted 保持不变。
        current.setToolInvocationId(entity.getToolInvocationId());
        current.setToolCallId(entity.getToolCallId());
        current.setArtifactRole(entity.getArtifactRole());
        current.setVisibility(entity.getVisibility());
        current.setSourceType(entity.getSourceType());
        current.setSourceId(entity.getSourceId());
        current.setSourceName(entity.getSourceName());
        current.setArtifactType(entity.getArtifactType());
        current.setArtifactName(entity.getArtifactName());
        current.setFileName(entity.getFileName());
        current.setStorageType(entity.getStorageType());
        current.setStorageRef(entity.getStorageRef());
        current.setStorageKey(entity.getStorageKey());
        current.setDownloadUrl(entity.getDownloadUrl());
        current.setPreviewUrl(entity.getPreviewUrl());
        current.setContentSummary(entity.getContentSummary());
        current.setMimeType(entity.getMimeType());
        current.setSize(entity.getSize());
        current.setFileSize(entity.getFileSize());
        current.setFileHash(entity.getFileHash());
        current.setMetadataJson(entity.getMetadataJson());
        current.setExt(entity.getExt() == null ? null : new java.util.LinkedHashMap<>(entity.getExt()));
        current.setUpdatedAt(entity.getUpdatedAt());
        return true;
    }

    @Override
    public Optional<ArtifactLedgerEntity> findByIdempotencyKey(String idempotencyKey) {
        if (idempotencyKey == null || idempotencyKey.isBlank()) {
            return Optional.empty();
        }
        return storage.stream().filter(item -> idempotencyKey.equals(item.getIdempotencyKey())).findFirst();
    }

    @Override
    public List<ArtifactLedgerEntity> findByRunId(String runId) {
        return storage.stream()
                .filter(item -> runId == null || runId.equals(item.getRunId()))
                .filter(this::activeReusableArtifact)
                .sorted(Comparator.comparing(ArtifactLedgerEntity::getCreatedAt, Comparator.nullsLast(Comparator.naturalOrder())))
                .collect(ArrayList::new, ArrayList::add, ArrayList::addAll);
    }

    @Override
    public List<ArtifactLedgerEntity> findByRunIds(List<String> runIds) {
        return runIds == null || runIds.isEmpty() ? List.of() : storage.stream()
                .filter(item -> runIds.contains(item.getRunId()))
                .filter(this::activeReusableArtifact)
                .sorted(Comparator.comparing(ArtifactLedgerEntity::getCreatedAt, Comparator.nullsLast(Comparator.naturalOrder())))
                .toList();
    }

    @Override
    public Optional<ArtifactLedgerEntity> findByArtifactId(String artifactId) {
        return storage.stream().filter(item -> artifactId != null && artifactId.equals(item.getArtifactId())).findFirst();
    }

    @Override
    public List<ArtifactLedgerEntity> findMigrationCandidates(int limit) {
        return storage.stream().filter(this::migrationCandidate)
                .sorted(Comparator.comparing(ArtifactLedgerEntity::getCreatedAt,
                        Comparator.nullsLast(Comparator.naturalOrder())))
                .limit(Math.max(1, Math.min(limit, 100))).toList();
    }

    @Override
    public synchronized boolean updateStorageLocator(String artifactId, String expectedStorageType,
                                                     String expectedStorageKey, String newStorageType,
                                                     String newStorageKey, String newStorageRef) {
        Optional<ArtifactLedgerEntity> current = findByArtifactId(artifactId);
        if (current.isEmpty() || !equals(expectedStorageType, current.get().getStorageType())
                || !equals(expectedStorageKey, current.get().getStorageKey())
                || Integer.valueOf(1).equals(current.get().getDeleted())) {
            return false;
        }
        ArtifactLedgerEntity entity = current.get();
        entity.setStorageType(newStorageType);
        entity.setStorageKey(newStorageKey);
        entity.setStorageRef(newStorageRef);
        entity.setUpdatedAt(java.time.Instant.now());
        return true;
    }

    @Override
    public List<ArtifactLedgerEntity> findByRunIdsIncludingDeleted(List<String> runIds) {
        return runIds == null || runIds.isEmpty() ? List.of() : storage.stream()
                .filter(item -> runIds.contains(item.getRunId()))
                .filter(this::realArtifact)
                .sorted(Comparator.comparing(ArtifactLedgerEntity::getCreatedAt, Comparator.nullsLast(Comparator.naturalOrder())))
                .toList();
    }

    @Override
    public Map<String, Integer> countVisibleOutputArtifactsBySessionIds(List<String> sessionIds) {
        if (sessionIds == null || sessionIds.isEmpty()) {
            return Map.of();
        }
        Set<String> wanted = new HashSet<>(sessionIds);
        Map<String, Integer> counts = new HashMap<>();
        for (ArtifactLedgerEntity item : storage) {
            if (!libraryDeliverable(item)) {
                continue;
            }
            String sessionId = effectiveSessionId(item);
            if (sessionId != null && wanted.contains(sessionId)) {
                counts.merge(sessionId, 1, Integer::sum);
            }
        }
        return counts;
    }

    @Override
    public List<ArtifactLedgerEntity> findByTraceId(String traceId, Integer limit) {
        return storage.stream()
                .filter(item -> traceId == null || traceId.equals(item.getTraceId()))
                .filter(this::activeReusableArtifact)
                .sorted(Comparator.comparing(ArtifactLedgerEntity::getCreatedAt, Comparator.nullsLast(Comparator.naturalOrder())))
                .limit(limit == null || limit <= 0 ? 100 : limit)
                .collect(ArrayList::new, ArrayList::add, ArrayList::addAll);
    }

    @Override
    public List<ArtifactLedgerEntity> findByToolInvocationId(String toolInvocationId) {
        return storage.stream()
                .filter(item -> toolInvocationId == null || toolInvocationId.equals(item.getToolInvocationId()))
                .filter(this::activeReusableArtifact)
                .sorted(Comparator.comparing(ArtifactLedgerEntity::getCreatedAt, Comparator.nullsLast(Comparator.naturalOrder())))
                .collect(ArrayList::new, ArrayList::add, ArrayList::addAll);
    }

    @Override
    public List<ArtifactLedgerEntity> findByRunIdAndToolCallId(String runId, String toolCallId) {
        return storage.stream()
                .filter(item -> runId == null || runId.equals(item.getRunId()))
                .filter(item -> toolCallId == null || toolCallId.equals(item.getToolCallId()))
                .filter(this::activeReusableArtifact)
                .sorted(Comparator.comparing(ArtifactLedgerEntity::getCreatedAt, Comparator.nullsLast(Comparator.naturalOrder())))
                .collect(ArrayList::new, ArrayList::add, ArrayList::addAll);
    }

    @Override
    public List<ArtifactLedgerEntity> findByRequestIdAndToolCallId(String requestId, String toolCallId) {
        return storage.stream()
                .filter(item -> requestId == null || requestId.equals(item.getRequestId()))
                .filter(item -> toolCallId == null || toolCallId.equals(item.getToolCallId()))
                .filter(this::activeReusableArtifact)
                .sorted(Comparator.comparing(ArtifactLedgerEntity::getCreatedAt, Comparator.nullsLast(Comparator.naturalOrder())))
                .collect(ArrayList::new, ArrayList::add, ArrayList::addAll);
    }

    @Override
    public List<ArtifactLedgerEntity> findPage(ArtifactLibraryQuery query) {
        UserRole role = query.admin() ? UserRole.ADMIN : UserRole.USER;
        return storage.stream()
                .filter(this::libraryDeliverable)
                .filter(item -> item.getCreatedAt() != null)
                .filter(item -> !query.lifecycleEnabled() || !ArtifactOwnership.sessionDeleted(item,
                        runLedgerRepository, sessionLedgerRepository, true))
                .filter(item -> query.artifactType() == null || query.artifactType().isBlank()
                        || query.artifactType().equalsIgnoreCase(item.getArtifactType()))
                .filter(item -> query.sessionId() == null || query.sessionId().isBlank()
                        || query.sessionId().equals(effectiveSessionId(item)))
                .filter(item -> matchesKeyword(item, query.keyword()))
                .filter(item -> query.createdAfter() == null
                        || !item.getCreatedAt().isBefore(query.createdAfter()))
                .filter(item -> OwnershipPolicy.canAccess(query.userId(), role,
                        ArtifactOwnership.ownerUserId(item, runLedgerRepository, sessionLedgerRepository,
                                conversationFileRepository)))
                .filter(item -> afterCursor(item, query.cursorCreatedAt(), query.cursorArtifactId()))
                .sorted(Comparator.comparing(ArtifactLedgerEntity::getCreatedAt).reversed()
                        .thenComparing(ArtifactLedgerEntity::getArtifactId, Comparator.reverseOrder()))
                .limit(Math.max(1, query.limit()))
                .collect(ArrayList::new, ArrayList::add, ArrayList::addAll);
    }

    @Override
    public synchronized boolean softDelete(String artifactId, Instant deletedAt) {
        Optional<ArtifactLedgerEntity> current = findByArtifactId(artifactId);
        if (current.isEmpty() || Integer.valueOf(1).equals(current.get().getDeleted())) {
            return false;
        }
        ArtifactLedgerEntity entity = current.get();
        entity.setDeleted(1);
        entity.setDeletedAt(deletedAt);
        entity.setUpdatedAt(Instant.now());
        return true;
    }

    @Override
    public List<ArtifactLedgerEntity> findContentCleanupCandidates(int limit) {
        int safeLimit = Math.max(1, Math.min(limit, 100));
        return storage.stream()
                .filter(item -> item != null && Integer.valueOf(1).equals(item.getDeleted()))
                .filter(item -> objectStorageType(item.getStorageType()))
                .filter(item -> hasText(item.getStorageKey()))
                .filter(item -> !ArtifactContentCleanup.alreadyHandled(item.getExt()))
                .sorted(Comparator.comparing(ArtifactLedgerEntity::getDeletedAt,
                                Comparator.nullsLast(Comparator.naturalOrder()))
                        .thenComparing(ArtifactLedgerEntity::getArtifactId,
                                Comparator.nullsLast(Comparator.naturalOrder())))
                .limit(safeLimit)
                .toList();
    }

    @Override
    public boolean hasActiveContentReference(String artifactId, String storageKey, String storageRef) {
        return storage.stream().anyMatch(item -> item != null
                && !Integer.valueOf(1).equals(item.getDeleted())
                && !(artifactId != null && artifactId.equals(item.getArtifactId()))
                && (matchesStorage(item, storageKey) || matchesStorage(item, storageRef)));
    }

    @Override
    public synchronized boolean markContentCleaned(String artifactId, Instant cleanedAt) {
        return markExt(artifactId, ArtifactContentCleanup.EXT_CLEANED_AT, cleanedAt);
    }

    @Override
    public synchronized boolean markContentCleanupRetainedShared(String artifactId, Instant at) {
        return markExt(artifactId, ArtifactContentCleanup.EXT_RETAINED_SHARED_AT, at);
    }

    private boolean markExt(String artifactId, String key, Instant at) {
        Optional<ArtifactLedgerEntity> current = findByArtifactId(artifactId);
        if (current.isEmpty() || !Integer.valueOf(1).equals(current.get().getDeleted())) {
            return false;
        }
        ArtifactLedgerEntity entity = current.get();
        Map<String, Object> ext = entity.getExt() == null
                ? new java.util.LinkedHashMap<>() : new java.util.LinkedHashMap<>(entity.getExt());
        ext.put(key, (at == null ? Instant.now() : at).toString());
        entity.setExt(ext);
        entity.setUpdatedAt(Instant.now());
        return true;
    }

    private boolean matchesStorage(ArtifactLedgerEntity item, String key) {
        if (!hasText(key)) {
            return false;
        }
        return key.equals(item.getStorageKey()) || key.equals(item.getStorageRef());
    }

    private boolean hasText(String value) {
        return value != null && !value.isBlank();
    }

    private boolean libraryDeliverable(ArtifactLedgerEntity item) {
        if (item == null || Integer.valueOf(1).equals(item.getDeleted())) {
            return false;
        }
        return equalsIgnoreCase("visible", item.getVisibility())
                && equalsIgnoreCase("output", item.getArtifactRole())
                && !equalsIgnoreCase("llm_response", item.getArtifactType())
                && !equalsIgnoreCase("tool_result", item.getArtifactType())
                && !equalsIgnoreCase("inline_summary", item.getStorageType());
    }

    private String effectiveSessionId(ArtifactLedgerEntity item) {
        if (runLedgerRepository == null || item.getRunId() == null || item.getRunId().isBlank()) {
            return item.getSessionId();
        }
        return runLedgerRepository.findByRunId(item.getRunId())
                .map(run -> run.getSessionId() == null || run.getSessionId().isBlank()
                        ? item.getSessionId() : run.getSessionId())
                .orElse(item.getSessionId());
    }

    private boolean matchesKeyword(ArtifactLedgerEntity item, String keyword) {
        if (keyword == null || keyword.isBlank()) {
            return true;
        }
        String needle = keyword.toLowerCase(Locale.ROOT);
        return contains(item.getArtifactName(), needle) || contains(item.getFileName(), needle)
                || contains(item.getContentSummary(), needle);
    }

    private boolean contains(String value, String lowerNeedle) {
        return value != null && value.toLowerCase(Locale.ROOT).contains(lowerNeedle);
    }

    private boolean afterCursor(ArtifactLedgerEntity item, Instant cursorAt, String cursorId) {
        if (cursorAt == null) {
            return true;
        }
        int byTime = item.getCreatedAt().compareTo(cursorAt);
        return byTime < 0 || (byTime == 0 && cursorId != null && item.getArtifactId().compareTo(cursorId) < 0);
    }

    private boolean activeReusableArtifact(ArtifactLedgerEntity item) {
        if (item == null || Integer.valueOf(1).equals(item.getDeleted())) {
            return false;
        }
        return realArtifact(item);
    }

    private boolean realArtifact(ArtifactLedgerEntity item) {
        if (item == null) {
            return false;
        }
        return !equalsIgnoreCase("llm_response", item.getArtifactType())
                && !equalsIgnoreCase("tool_result", item.getArtifactType())
                && !equalsIgnoreCase("inline_summary", item.getStorageType());
    }

    private boolean equalsIgnoreCase(String expected, String actual) {
        return expected.equalsIgnoreCase(actual == null ? "" : actual);
    }

    private boolean migrationCandidate(ArtifactLedgerEntity item) {
        return activeReusableArtifact(item)
                && equalsIgnoreCase("local_artifact_storage", item.getStorageType())
                && equalsIgnoreCase("visible", item.getVisibility())
                && equalsIgnoreCase("output", item.getArtifactRole())
                && item.getStorageKey() != null && !item.getStorageKey().isBlank();
    }

    /** 只清理受控对象存储（local/s3）的 v1 对象；遗留 file_ref 路径不在此任务内擅自删除。 */
    private boolean objectStorageType(String storageType) {
        return equalsIgnoreCase("local_artifact_storage", storageType)
                || equalsIgnoreCase("s3_object_storage", storageType);
    }

    private boolean equals(String expected, String actual) {
        return expected == null ? actual == null : expected.equals(actual);
    }
}
