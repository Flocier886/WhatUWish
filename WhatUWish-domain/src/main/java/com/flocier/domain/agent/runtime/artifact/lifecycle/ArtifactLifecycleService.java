package com.flocier.domain.agent.runtime.artifact.lifecycle;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONArray;
import com.alibaba.fastjson.JSONObject;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.agent.ledger.service.LedgerRecordingService;
import lombok.RequiredArgsConstructor;
import org.apache.commons.lang3.StringUtils;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

/**
 * T-20261206-12：Artifact 逻辑身份与版本生命周期的唯一入口。
 *
 * <p>逻辑 ID = {@code UUID("artifact-logical-v1|" + runId + "|" + normalizedRelativePath)}；
 * fileHash 只做版本/完整性。首建 insert；完全重复 no-op；同路径内容变化原地 update，
 * 旧版本快照写入 {@code ext.supersededVersions}（最近 5 条）。</p>
 */
@Service
@RequiredArgsConstructor
public class ArtifactLifecycleService {

    public static final String SUPERSEDED_VERSIONS_KEY = "supersededVersions";
    private static final int MAX_SUPERSEDED_VERSIONS = 5;

    private final LedgerRecordingService ledgerRecordingService;

    /** 只读探测，供调用方在写对象存储前判断 no-op。 */
    public ArtifactLifecycleProbe probe(ArtifactRegistrationCommand command) {
        validate(command);
        ArtifactIdentity.Identity identity = resolveIdentity(command);
        ArtifactLedgerEntity existing = findExisting(command, identity);
        if (existing == null) {
            return new ArtifactLifecycleProbe(identity, null, false, "none");
        }
        boolean sameContent = sameContent(existing, command);
        return new ArtifactLifecycleProbe(identity, existing, sameContent,
                sameContent ? "duplicate" : "version_changed");
    }

    public ArtifactLifecycleResult register(ArtifactRegistrationCommand command) {
        validate(command);
        ArtifactIdentity.Identity identity = resolveIdentity(command);
        ArtifactLedgerEntity existing = findExisting(command, identity);
        Instant now = Instant.now();
        if (existing == null) {
            ArtifactLedgerEntity entity = buildEntity(command, identity, now);
            ArtifactLedgerEntity recorded = ledgerRecordingService.recordArtifact(entity, identity.logical());
            if (recorded == null) {
                throw new IllegalStateException("Artifact 登记失败");
            }
            boolean created = entity.getArtifactId().equals(recorded.getArtifactId());
            return new ArtifactLifecycleResult(recorded, created, false, identity.logical(),
                    created ? "created" : "legacy_duplicate");
        }
        if (sameContent(existing, command)) {
            return new ArtifactLifecycleResult(existing, false, false, identity.logical(), "duplicate");
        }
        String expectedFileHash = existing.getFileHash();
        ArtifactLedgerEntity refreshed = refreshedEntity(existing, command, now);
        if (ledgerRecordingService.updateArtifact(refreshed, expectedFileHash)) {
            return new ArtifactLifecycleResult(refreshed, false, true, identity.logical(), "version_updated");
        }
        // 0 行：重读一次；若版本仍是 expected 再重试一次，否则视为他人已更新，绝不覆盖。
        ArtifactLedgerEntity current = ledgerRecordingService.findArtifactByArtifactId(existing.getArtifactId());
        if (current != null && Objects.equals(current.getFileHash(), expectedFileHash)) {
            ArtifactLedgerEntity retry = refreshedEntity(current, command, now);
            if (ledgerRecordingService.updateArtifact(retry, expectedFileHash)) {
                return new ArtifactLifecycleResult(retry, false, true, identity.logical(), "version_updated");
            }
            current = ledgerRecordingService.findArtifactByArtifactId(existing.getArtifactId());
        }
        return new ArtifactLifecycleResult(current == null ? existing : current,
                false, false, identity.logical(), "update_conflict");
    }

    private ArtifactIdentity.Identity resolveIdentity(ArtifactRegistrationCommand command) {
        String path = ArtifactIdentity.normalizeRelativePath(command.getRelativePath());
        if (path != null && StringUtils.isNotBlank(command.getRunId())) {
            String artifactId = ArtifactIdentity.logicalArtifactId(command.getRunId(), path);
            if (artifactId != null) {
                return new ArtifactIdentity.Identity(artifactId, true, path, null, "logical");
            }
        }
        String stableRef = firstNonBlank(command.getStorageRef(), command.getStorageKey(),
                command.getDownloadUrl(), command.getPreviewUrl());
        // 富工具/通用工具已带协议 artifactId（Report/Image 终态校验、web_fetch observation 直接引用它）。
        // T-12 不修改这些工具，故保留其协议 ID 作为账本身份；stableRef 仅作为无协议 ID 时的回退。
        if (StringUtils.isNotBlank(command.getDescriptorArtifactId())) {
            return new ArtifactIdentity.Identity(command.getDescriptorArtifactId(), false, null,
                    stableRef, "protocol_id");
        }
        if (stableRef != null && StringUtils.isNotBlank(command.getRunId())) {
            String artifactId = ArtifactIdentity.stableRefArtifactId(command.getRunId(), stableRef);
            if (artifactId != null) {
                return new ArtifactIdentity.Identity(artifactId, false, null, stableRef, "stable_ref");
            }
        }
        return new ArtifactIdentity.Identity(UUID.randomUUID().toString(), false, null, null, "version_only");
    }

    private ArtifactLedgerEntity findExisting(ArtifactRegistrationCommand command,
                                              ArtifactIdentity.Identity identity) {
        ArtifactLedgerEntity byId = ledgerRecordingService.findArtifactByArtifactId(identity.artifactId());
        if (byId != null) {
            return byId;
        }
        // T-07 兜底只适用于逻辑路径（同路径/同文件名+hash）。富工具的协议 ID 是终态契约键，
        // 不能跨 ID 复用到旧行，否则工具返回的新 ID 与账本旧 ID 分叉。
        if (!identity.logical()) {
            return null;
        }
        ArtifactLedgerEntity candidate = ArtifactLedgerEntity.builder()
                .runId(command.getRunId())
                .fileName(command.getFileName())
                .fileHash(command.getFileHash())
                .metadataJson(identity.relativePath() == null ? null
                        : JSON.toJSONString(Map.of("relativePath", identity.relativePath())))
                .deleted(0)
                .build();
        return ledgerRecordingService.findRecordedSameOutput(candidate);
    }

    private boolean sameContent(ArtifactLedgerEntity existing, ArtifactRegistrationCommand command) {
        String leftHash = existing.getFileHash();
        String rightHash = command.getFileHash();
        if (StringUtils.isNotBlank(leftHash) && StringUtils.isNotBlank(rightHash)) {
            return leftHash.equals(rightHash);
        }
        if (StringUtils.isNotBlank(leftHash) || StringUtils.isNotBlank(rightHash)) {
            return false;
        }
        String leftStorage = firstNonBlank(existing.getStorageKey(), existing.getStorageRef());
        String rightStorage = firstNonBlank(command.getStorageKey(), command.getStorageRef());
        if (leftStorage != null || rightStorage != null) {
            return Objects.equals(leftStorage, rightStorage);
        }
        Long leftSize = existing.getFileSize() != null ? existing.getFileSize() : existing.getSize();
        Long rightSize = command.effectiveFileSize();
        return leftSize != null && leftSize.equals(rightSize);
    }

    private ArtifactLedgerEntity buildEntity(ArtifactRegistrationCommand command,
                                             ArtifactIdentity.Identity identity, Instant now) {
        String artifactId = StringUtils.defaultIfBlank(identity.artifactId(), UUID.randomUUID().toString());
        String fileName = firstNonBlank(command.getFileName(), command.getArtifactName());
        Long size = command.effectiveFileSize();
        return ArtifactLedgerEntity.builder()
                .artifactId(artifactId)
                .runId(command.getRunId())
                .sessionId(command.getSessionId())
                .requestId(command.getRequestId())
                .traceId(command.getTraceId())
                .toolInvocationId(command.getToolInvocationId())
                .toolCallId(command.getToolCallId())
                .artifactRole(StringUtils.defaultIfBlank(command.getArtifactRole(), "output"))
                .visibility(StringUtils.defaultIfBlank(command.getVisibility(), "visible"))
                .sourceType(StringUtils.defaultIfBlank(command.getSourceType(), "tool_output"))
                .sourceId(command.getSourceId())
                .sourceName(command.getSourceName())
                .artifactType(StringUtils.defaultIfBlank(command.getArtifactType(), "file"))
                .artifactName(firstNonBlank(command.getArtifactName(), fileName))
                .fileName(fileName)
                .storageType(command.getStorageType())
                .storageRef(command.getStorageRef())
                .storageKey(command.getStorageKey())
                .downloadUrl(command.getDownloadUrl())
                .previewUrl(command.getPreviewUrl())
                .contentSummary(command.getContentSummary())
                .mimeType(command.getMimeType())
                .size(size)
                .fileSize(size)
                .fileHash(command.getFileHash())
                .metadataJson(metadataJson(command.getMetadata()))
                .deleted(0)
                .idempotencyKey(idempotencyKey(command, identity, artifactId))
                .ext(copyMap(command.getExt()))
                .createdAt(now)
                .updatedAt(now)
                .build();
    }

    /**
     * 构造同 ID 的新版本实体。immutable 字段全部取 existing；可变字段优先取命令值，
     * 命令缺省时保留旧值。旧版本快照追加到 ext.supersededVersions（最近 5 条）。
     */
    private ArtifactLedgerEntity refreshedEntity(ArtifactLedgerEntity existing,
                                                 ArtifactRegistrationCommand command, Instant now) {
        Long size = command.effectiveFileSize() != null ? command.effectiveFileSize()
                : (existing.getFileSize() != null ? existing.getFileSize() : existing.getSize());
        String fileName = firstNonBlank(command.getFileName(), command.getArtifactName(), existing.getFileName());
        Map<String, Object> ext = mergeExt(existing.getExt(), command.getExt(), versionSnapshot(existing));
        return ArtifactLedgerEntity.builder()
                .artifactId(existing.getArtifactId())
                .runId(existing.getRunId())
                .sessionId(existing.getSessionId())
                .requestId(existing.getRequestId())
                .traceId(existing.getTraceId())
                .toolInvocationId(firstNonBlank(command.getToolInvocationId(), existing.getToolInvocationId()))
                .toolCallId(firstNonBlank(command.getToolCallId(), existing.getToolCallId()))
                .artifactRole(firstNonBlank(command.getArtifactRole(), existing.getArtifactRole()))
                .visibility(firstNonBlank(command.getVisibility(), existing.getVisibility()))
                .sourceType(firstNonBlank(command.getSourceType(), existing.getSourceType()))
                .sourceId(firstNonBlank(command.getSourceId(), existing.getSourceId()))
                .sourceName(firstNonBlank(command.getSourceName(), existing.getSourceName()))
                .artifactType(firstNonBlank(command.getArtifactType(), existing.getArtifactType()))
                .artifactName(firstNonBlank(command.getArtifactName(), fileName, existing.getArtifactName()))
                .fileName(fileName)
                .storageType(firstNonBlank(command.getStorageType(), existing.getStorageType()))
                .storageRef(firstNonBlank(command.getStorageRef(), existing.getStorageRef()))
                .storageKey(firstNonBlank(command.getStorageKey(), existing.getStorageKey()))
                .downloadUrl(firstNonBlank(command.getDownloadUrl(), existing.getDownloadUrl()))
                .previewUrl(firstNonBlank(command.getPreviewUrl(), existing.getPreviewUrl()))
                .contentSummary(firstNonBlank(command.getContentSummary(), existing.getContentSummary()))
                .mimeType(firstNonBlank(command.getMimeType(), existing.getMimeType()))
                .size(size)
                .fileSize(size)
                .fileHash(firstNonBlank(command.getFileHash(), existing.getFileHash()))
                .metadataJson(command.getMetadata() == null || command.getMetadata().isEmpty()
                        ? existing.getMetadataJson() : metadataJson(command.getMetadata()))
                .deleted(existing.getDeleted())
                .idempotencyKey(existing.getIdempotencyKey())
                .ext(ext)
                .createdAt(existing.getCreatedAt())
                .updatedAt(now)
                .build();
    }

    private Map<String, Object> versionSnapshot(ArtifactLedgerEntity existing) {
        Map<String, Object> snapshot = new LinkedHashMap<>();
        snapshot.put("fileHash", existing.getFileHash());
        snapshot.put("storageKey", existing.getStorageKey());
        snapshot.put("fileSize", existing.getFileSize() != null ? existing.getFileSize() : existing.getSize());
        snapshot.put("toolCallId", existing.getToolCallId());
        snapshot.put("updatedAt", existing.getUpdatedAt() == null ? null : existing.getUpdatedAt().toString());
        return snapshot;
    }

    private Map<String, Object> mergeExt(Map<String, Object> existingExt, Map<String, Object> commandExt,
                                         Map<String, Object> newSnapshot) {
        Map<String, Object> merged = copyMap(existingExt);
        if (commandExt != null) {
            commandExt.forEach((key, value) -> {
                if (value != null) {
                    merged.put(key, value);
                }
            });
        }
        List<Map<String, Object>> versions = supersededVersions(existingExt);
        versions.add(newSnapshot);
        while (versions.size() > MAX_SUPERSEDED_VERSIONS) {
            versions.remove(0);
        }
        merged.put(SUPERSEDED_VERSIONS_KEY, versions);
        return merged;
    }

    @SuppressWarnings("unchecked")
    private List<Map<String, Object>> supersededVersions(Map<String, Object> ext) {
        List<Map<String, Object>> versions = new ArrayList<>();
        if (ext == null) {
            return versions;
        }
        Object raw = ext.get(SUPERSEDED_VERSIONS_KEY);
        if (raw instanceof JSONArray array) {
            for (Object item : array) {
                if (item instanceof JSONObject object) {
                    versions.add(new LinkedHashMap<>(object));
                }
            }
        } else if (raw instanceof List<?> list) {
            for (Object item : list) {
                if (item instanceof Map<?, ?> map) {
                    Map<String, Object> copy = new LinkedHashMap<>();
                    map.forEach((key, value) -> copy.put(String.valueOf(key), value));
                    versions.add(copy);
                }
            }
        }
        while (versions.size() > MAX_SUPERSEDED_VERSIONS) {
            versions.remove(0);
        }
        return versions;
    }

    private String idempotencyKey(ArtifactRegistrationCommand command,
                                  ArtifactIdentity.Identity identity, String artifactId) {
        if ("logical".equals(identity.reason())) {
            return "artifact:logical:" + artifactId;
        }
        if ("stable_ref".equals(identity.reason())) {
            return "artifact:ref:" + artifactId;
        }
        String raw = String.join("|", StringUtils.defaultString(command.getRunId()),
                StringUtils.defaultString(command.getToolCallId()),
                StringUtils.defaultString(command.getDescriptorArtifactId()),
                StringUtils.defaultString(identity.stableRef()));
        return "artifact:version:" + sha256(raw).substring(0, 48);
    }

    private String metadataJson(Map<String, Object> metadata) {
        return metadata == null || metadata.isEmpty() ? null : JSON.toJSONString(metadata);
    }

    private Map<String, Object> copyMap(Map<String, Object> source) {
        return source == null ? new LinkedHashMap<>() : new LinkedHashMap<>(source);
    }

    private String firstNonBlank(String... values) {
        if (values == null) {
            return null;
        }
        for (String value : values) {
            if (StringUtils.isNotBlank(value)) {
                return value;
            }
        }
        return null;
    }

    private String sha256(String value) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(StringUtils.defaultString(value).getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("SHA-256 算法不可用", exception);
        }
    }

    private void validate(ArtifactRegistrationCommand command) {
        if (command == null || StringUtils.isBlank(command.getRunId())) {
            throw new IllegalArgumentException("Artifact 登记缺少 Run 身份");
        }
    }
}
