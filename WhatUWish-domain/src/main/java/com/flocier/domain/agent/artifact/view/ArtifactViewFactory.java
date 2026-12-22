package com.flocier.domain.agent.artifact.view;

import com.flocier.domain.agent.artifact.content.ArtifactDeliveryFile;
import com.flocier.domain.agent.artifact.content.ArtifactDeliveryFileMapper;
import com.flocier.domain.agent.artifact.content.ArtifactPreviewDescriptor;
import com.flocier.domain.agent.artifact.content.ArtifactPreviewPolicy;
import com.flocier.domain.agent.artifact.version.ArtifactVersionHistory;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.agent.ledger.model.replay.ArtifactReplayEntry;
import com.flocier.types.artifact.model.ArtifactAccessState;
import org.apache.commons.lang3.StringUtils;

import java.util.regex.Pattern;

/**
 * 实时事件与历史回放共用的 ArtifactViewV1 构建器。
 *
 * <p>访问态以调用方已经确认的 {@link ArtifactDeliveryFile} 为准，本类只做投影；
 * 所有输出都经过敏感字段与相对路径清洗，任何非法输入都降级为 null 而不抛错。</p>
 */
public final class ArtifactViewFactory {
    private static final Pattern RELATIVE_PATH =
            Pattern.compile("^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*$");
    private static final int RELATIVE_PATH_MAX_LENGTH = 255;
    private static final int RUN_TASK_MAX_LENGTH = 2000;
    private static final String DEFAULT_NAME = "未命名产物";
    private static final String DEFAULT_ARTIFACT_TYPE = "artifact";

    private ArtifactViewFactory() {
    }

    /** 兼容旧调用：没有 Run 任务文本时 provenance.runTask 为 null。 */
    public static ArtifactViewV1 fromLive(ArtifactLedgerEntity artifact, ArtifactDeliveryFile delivery,
                                          String reference) {
        return fromLive(artifact, delivery, reference, null, null, null);
    }

    /** 兼容旧调用：没有 stepNo / primary 信息时保持 null（实时创建阶段 primary 仍未知）。 */
    public static ArtifactViewV1 fromLive(ArtifactLedgerEntity artifact, ArtifactDeliveryFile delivery,
                                          String reference, String runTask) {
        return fromLive(artifact, delivery, reference, runTask, null, null);
    }

    /** 实时 ARTIFACT_CREATED：stepNo 来自工具调用账本（缺失时 null），primary 保持未知。 */
    public static ArtifactViewV1 fromLive(ArtifactLedgerEntity artifact, ArtifactDeliveryFile delivery,
                                          String reference, String runTask, Integer stepNo) {
        return fromLive(artifact, delivery, reference, runTask, stepNo, null);
    }

    /**
     * 实时/产物库共用投影：primary 仅由只读宿主传入（实时创建事件保持 null）；
     * stepNo 只接受稳定账本来源的工具步骤号，缺失保持 null，不伪造数字。
     */
    public static ArtifactViewV1 fromLive(ArtifactLedgerEntity artifact, ArtifactDeliveryFile delivery,
                                          String reference, String runTask, Integer stepNo, Boolean primary) {
        ArtifactViewProvenance provenance = ArtifactViewProvenance.builder()
                .sourceType(artifact == null ? null : blankToNull(artifact.getSourceType()))
                .sourceName(artifact == null ? null : blankToNull(artifact.getSourceName()))
                .toolInvocationId(artifact == null ? null : blankToNull(artifact.getToolInvocationId()))
                .toolCallId(artifact == null ? null : blankToNull(artifact.getToolCallId()))
                .stepNo(stepNo)
                .stage(delivery == null ? null : blankToNull(delivery.getSourceStage()))
                .runTask(sanitizeRunTask(runTask))
                .build();
        return build(delivery, reference, visibility(artifact == null ? null : artifact.getVisibility()),
                metadataRelativePath(artifact == null ? null : artifact.getMetadataJson()), provenance, primary, null,
                artifact == null ? null : artifact.getRunId(),
                artifact == null ? null : artifact.getSessionId(),
                artifact == null ? null : originFileName(artifact.getFileName()),
                artifact == null ? null : iso(artifact.getCreatedAt()),
                artifact == null ? null : artifact.getFileName());
    }

    /**
     * 回放 ARTIFACT_CREATED：只有调用方给出权威主交付 ID 时才写布尔，否则保持 null。
     */
    public static ArtifactViewV1 fromReplay(ArtifactReplayEntry artifact, ArtifactDeliveryFile delivery,
                                            String reference, String primaryArtifactId) {
        return fromReplay(artifact, delivery, reference, primaryArtifactId, null);
    }

    public static ArtifactViewV1 fromReplay(ArtifactReplayEntry artifact, ArtifactDeliveryFile delivery,
                                            String reference, String primaryArtifactId, String runTask) {
        String artifactId = delivery == null ? null : delivery.getArtifactId();
        Boolean primary = StringUtils.isBlank(primaryArtifactId) || artifactId == null
                ? null : Boolean.valueOf(primaryArtifactId.equals(artifactId));
        ArtifactViewProvenance provenance = ArtifactViewProvenance.builder()
                .sourceType(artifact == null ? null : blankToNull(artifact.getSourceType()))
                .sourceName(artifact == null ? null : blankToNull(artifact.getSourceName()))
                .toolInvocationId(artifact == null ? null : blankToNull(artifact.getToolInvocationId()))
                .toolCallId(artifact == null ? null : blankToNull(artifact.getToolCallId()))
                .stepNo(artifact == null ? null : artifact.getStepNo())
                .stage(delivery == null ? null : blankToNull(delivery.getSourceStage()))
                .runTask(sanitizeRunTask(runTask))
                .build();
        return build(delivery, reference, visibility(artifact == null ? null : artifact.getVisibility()),
                sanitizeRelativePath(artifact == null ? null : artifact.getRelativePath()), provenance, primary, null,
                artifact == null || artifact.getMetadata() == null ? null : artifact.getMetadata().getRunId(),
                null,
                // 回放条目没有原始文件名字段；name 已是展示名，不能冒充 originFileName。
                null,
                artifact == null || artifact.getMetadata() == null ? null
                        : iso(artifact.getMetadata().getOccurredAt()),
                // 回放条目没有原始文件名字段；展示名含扩展名，用于识别预览格式。
                artifact == null ? null : artifact.getName());
    }

    /**
     * 兼容旧 {@code ArtifactCreatedPayload} 构造器：没有来源/相对路径时仍生成可渲染视图。
     */
    public static ArtifactViewV1 fromFlat(String artifactId, String reference, String name, String artifactType,
                                          String mimeType, Long size, String summary, String visibility,
                                          String accessState, ArtifactPreviewDescriptor preview,
                                          boolean downloadSupported) {
        ArtifactAccessState state = parseAccessState(accessState);
        ArtifactPreviewDescriptor effectivePreview = state == ArtifactAccessState.AVAILABLE ? preview : null;
        return ArtifactViewV1.builder()
                .previewUnavailable(previewUnavailable(state, effectivePreview, mimeType, name, size))
                .artifactId(blankToNull(artifactId))
                .reference(blankToNull(reference))
                .runId(null)
                .sessionId(null)
                .originFileName(null)
                .createdAt(null)
                .name(StringUtils.defaultIfBlank(name, DEFAULT_NAME))
                .artifactType(StringUtils.defaultIfBlank(artifactType, DEFAULT_ARTIFACT_TYPE))
                .mimeType(blankToNull(mimeType))
                .size(size)
                .summary(blankToNull(summary))
                .visibility(visibility(visibility))
                .primary(null)
                .relativePath(null)
                .access(access(state, null))
                .preview(effectivePreview)
                .capabilities(capabilities(effectivePreview, downloadSupported))
                .provenance(null)
                .build();
    }

    /**
     * T-20261212-145：在既有受控视图上附加版本读模型。字段是 additive/nullable，
     * 不改变任何既有字段或访问/预览语义；旧产物无历史时为 1 个版本。
     */
    public static ArtifactViewV1 withVersionHistory(ArtifactViewV1 view, ArtifactVersionHistory history) {
        if (view == null) {
            return null;
        }
        ArtifactVersionHistory resolved = history == null ? ArtifactVersionHistory.from(null) : history;
        return view.toBuilder()
                .versionCount(resolved.versionCount())
                .currentVersionId(resolved.currentVersionId())
                .versions(resolved.versions())
                .build();
    }

    /** 供调用方复用的相对路径白名单校验；非法值返回 null，不抛错。 */
    public static String sanitizeRelativePath(String candidate) {
        if (StringUtils.isBlank(candidate)) {
            return null;
        }
        if (candidate.length() > RELATIVE_PATH_MAX_LENGTH || !RELATIVE_PATH.matcher(candidate).matches()) {
            return null;
        }
        for (String segment : candidate.split("/")) {
            if ("..".equals(segment) || ".".equals(segment)) {
                return null;
            }
        }
        return candidate;
    }

    /** 从既有 metadata_json 读取受控相对路径；解析失败或缺失返回 null。 */
    public static String metadataRelativePath(String metadataJson) {
        return sanitizeRelativePath(ArtifactDeliveryFileMapper.metadataRelativePath(metadataJson));
    }

    private static ArtifactViewV1 build(ArtifactDeliveryFile delivery, String reference, String visibility,
                                        String relativePath, ArtifactViewProvenance provenance, Boolean primary,
                                        ArtifactMissingReason reasonOverride, String runId, String sessionId,
                                        String originFileName, String createdAt, String fileName) {
        ArtifactAccessState state = delivery == null || delivery.getAccessState() == null
                ? ArtifactAccessState.UNAVAILABLE : delivery.getAccessState();
        ArtifactPreviewDescriptor preview = delivery == null || state != ArtifactAccessState.AVAILABLE
                ? null : delivery.getPreview();
        return ArtifactViewV1.builder()
                .previewUnavailable(previewUnavailable(state, preview,
                        delivery == null ? null : delivery.getMimeType(),
                        StringUtils.defaultIfBlank(fileName, delivery == null ? null : delivery.getName()),
                        delivery == null ? null : delivery.getSize()))
                .artifactId(delivery == null ? null : blankToNull(delivery.getArtifactId()))
                .reference(blankToNull(reference))
                .runId(blankToNull(runId))
                .sessionId(blankToNull(sessionId))
                .originFileName(blankToNull(originFileName))
                .createdAt(createdAt)
                .name(delivery == null ? DEFAULT_NAME
                        : StringUtils.defaultIfBlank(delivery.getName(), DEFAULT_NAME))
                .artifactType(delivery == null ? DEFAULT_ARTIFACT_TYPE
                        : StringUtils.defaultIfBlank(delivery.getArtifactType(), DEFAULT_ARTIFACT_TYPE))
                .mimeType(delivery == null ? null : blankToNull(delivery.getMimeType()))
                .size(delivery == null ? null : delivery.getSize())
                .summary(delivery == null ? null : blankToNull(delivery.getSummary()))
                .visibility(visibility)
                .primary(primary)
                .relativePath(relativePath)
                .access(access(state, reasonOverride))
                .preview(preview)
                .capabilities(capabilities(preview, delivery != null && delivery.isDownloadSupported()))
                .provenance(hasProvenance(provenance) ? provenance : null)
                .build();
    }

    private static ArtifactViewAccess access(ArtifactAccessState state, ArtifactMissingReason reasonOverride) {
        ArtifactAccessState resolved = state == null ? ArtifactAccessState.UNAVAILABLE : state;
        if (resolved == ArtifactAccessState.AVAILABLE) {
            return ArtifactViewAccess.builder().state(ArtifactAccessState.AVAILABLE.name()).build();
        }
        ArtifactMissingReason reason = reasonOverride == null ? defaultReason(resolved) : reasonOverride;
        return ArtifactViewAccess.builder()
                .state(resolved.name())
                .missingReason(reason.name())
                .missingMessage(message(reason))
                .build();
    }

    private static ArtifactMissingReason defaultReason(ArtifactAccessState state) {
        return switch (state) {
            case FORBIDDEN -> ArtifactMissingReason.ACCESS_DENIED;
            case UNAVAILABLE -> ArtifactMissingReason.STORAGE_UNAVAILABLE;
            // 回放中的 NOT_FOUND 来自账本软删除；存储缺失走 UNAVAILABLE。
            case NOT_FOUND -> ArtifactMissingReason.DELETED;
            default -> ArtifactMissingReason.UNKNOWN;
        };
    }

    private static String message(ArtifactMissingReason reason) {
        return switch (reason) {
            case DELETED -> "产物已被删除";
            case EXPIRED -> "产物已过期";
            case ACCESS_DENIED -> "你没有访问此产物的权限";
            case STORAGE_UNAVAILABLE -> "产物暂时无法读取，请稍后重试";
            case UNKNOWN -> "产物不存在或已不可用";
        };
    }

    /**
     * 仅“可访问 + 无 preview + 格式已识别 + 超过该 kind 上限”才给出 OVERSIZE；
     * 未知格式、大小未知/非法、access 非 AVAILABLE 一律返回 null，保持旧显示路径。
     */
    private static ArtifactViewV1.PreviewUnavailable previewUnavailable(ArtifactAccessState state,
                                                                        ArtifactPreviewDescriptor preview,
                                                                        String mimeType, String fileName, Long size) {
        if (state != ArtifactAccessState.AVAILABLE || preview != null || size == null || size < 0) {
            return null;
        }
        Long limit = ArtifactPreviewPolicy.previewLimitBytes(mimeType, fileName);
        if (limit == null || size <= limit) {
            return null;
        }
        return ArtifactViewV1.PreviewUnavailable.oversize(size, limit);
    }

    private static ArtifactViewCapabilities capabilities(ArtifactPreviewDescriptor preview, boolean downloadSupported) {
        return ArtifactViewCapabilities.builder()
                .preview(preview != null)
                .download(downloadSupported)
                .build();
    }

    private static boolean hasProvenance(ArtifactViewProvenance provenance) {
        return provenance != null && (provenance.getSourceType() != null
                || provenance.getSourceName() != null
                || provenance.getToolInvocationId() != null
                || provenance.getToolCallId() != null
                || provenance.getStepNo() != null
                || provenance.getStage() != null
                || provenance.getRunTask() != null);
    }

    /** Run 任务来自用户输入；去掉控制字符并限长，避免视图被超长正文撑爆。 */
    private static String sanitizeRunTask(String value) {
        if (StringUtils.isBlank(value)) {
            return null;
        }
        String normalized = value.replace("\r\n", "\n").replace('\r', '\n')
                .replaceAll("[\\p{Cntrl}&&[^\\n\\t]]", "").trim();
        if (normalized.isEmpty()) {
            return null;
        }
        return normalized.length() <= RUN_TASK_MAX_LENGTH
                ? normalized : normalized.substring(0, RUN_TASK_MAX_LENGTH) + "…";
    }

    private static ArtifactAccessState parseAccessState(String value) {
        try {
            return ArtifactAccessState.valueOf(StringUtils.defaultIfBlank(value, "UNAVAILABLE"));
        } catch (IllegalArgumentException ignored) {
            return ArtifactAccessState.UNAVAILABLE;
        }
    }

    private static String iso(java.time.Instant value) {
        return value == null ? null : value.toString();
    }

    /** 原始文件名只取 basename，避免把服务端目录/存储路径带进视图。 */
    private static String originFileName(String value) {
        if (StringUtils.isBlank(value)) {
            return null;
        }
        String normalized = value.replace('\\', '/');
        int separator = normalized.lastIndexOf('/');
        String name = separator >= 0 ? normalized.substring(separator + 1) : normalized;
        return StringUtils.isBlank(name) ? null : blankToNull(name.trim());
    }

    private static String visibility(String value) {
        return "visible".equalsIgnoreCase(value) ? "VISIBLE" : "RESTRICTED";
    }

    private static String blankToNull(String value) {
        return StringUtils.isBlank(value) ? null : value;
    }
}
