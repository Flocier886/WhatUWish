package com.flocier.domain.agent.ledger.model.replay;

import com.flocier.types.artifact.model.ArtifactAccessState;
import com.flocier.domain.agent.artifact.content.ArtifactPreviewPolicy;
import com.flocier.domain.agent.artifact.content.ArtifactPreviewDescriptor;
import lombok.Getter;

/** 可见 artifact 的白名单元数据回放条目。 */
@Getter
public final class ArtifactReplayEntry implements ReplayTimelineEntry {

    private final ReplayEntryMetadata metadata;
    private final String llmInvocationId;
    private final String toolInvocationId;
    private final String artifactId;
    private final String name;
    private final String artifactType;
    private final String mimeType;
    private final Long size;
    private final String summary;
    private final String visibility;
    private final String sourceToolInvocationId;
    private final String sourceStage;
    private final String accessState;
    private final boolean previewSupported;
    private final boolean downloadSupported;
    private final ArtifactPreviewDescriptor preview;
    /** 以下为 ArtifactViewV1 所需的可选来源/路径字段；旧构造器缺省为 null。 */
    private final String sourceType;
    private final String sourceName;
    private final String toolCallId;
    private final String relativePath;
    /** 与实时事件同一 firstNonBlank(sourceId, artifactId) 规则的交付引用来源。 */
    private final String sourceId;
    /** 关联工具调用账本的稳定步骤号；旧条目/无工具关联时为 null。 */
    private final Integer stepNo;

    public ArtifactReplayEntry(ReplayEntryMetadata metadata, String llmInvocationId, String toolInvocationId,
                               String artifactId, String name, String artifactType, String mimeType, Long size,
                               String summary, String visibility, String sourceToolInvocationId) {
        this(metadata, llmInvocationId, toolInvocationId, artifactId, name, artifactType, mimeType, size,
                summary, visibility, sourceToolInvocationId, null, "AVAILABLE",
                ArtifactPreviewPolicy.describe(ArtifactAccessState.AVAILABLE, mimeType, name, size) != null, true, null);
    }

    public ArtifactReplayEntry(ReplayEntryMetadata metadata, String llmInvocationId, String toolInvocationId,
                               String artifactId, String name, String artifactType, String mimeType, Long size,
                               String summary, String visibility, String sourceToolInvocationId, String sourceStage,
                               String accessState, boolean previewSupported, boolean downloadSupported) {
        this(metadata, llmInvocationId, toolInvocationId, artifactId, name, artifactType, mimeType, size,
                summary, visibility, sourceToolInvocationId, sourceStage, accessState, previewSupported,
                downloadSupported, null);
    }

    public ArtifactReplayEntry(ReplayEntryMetadata metadata, String llmInvocationId, String toolInvocationId,
                               String artifactId, String name, String artifactType, String mimeType, Long size,
                               String summary, String visibility, String sourceToolInvocationId, String sourceStage,
                               String accessState, boolean previewSupported, boolean downloadSupported,
                               ArtifactPreviewDescriptor preview) {
        this(metadata, llmInvocationId, toolInvocationId, artifactId, name, artifactType, mimeType, size,
                summary, visibility, sourceToolInvocationId, sourceStage, accessState, previewSupported,
                downloadSupported, preview, null, null, null, null, null);
    }

    public ArtifactReplayEntry(ReplayEntryMetadata metadata, String llmInvocationId, String toolInvocationId,
                               String artifactId, String name, String artifactType, String mimeType, Long size,
                               String summary, String visibility, String sourceToolInvocationId, String sourceStage,
                               String accessState, boolean previewSupported, boolean downloadSupported,
                               ArtifactPreviewDescriptor preview, String sourceType, String sourceName,
                               String toolCallId, String relativePath) {
        this(metadata, llmInvocationId, toolInvocationId, artifactId, name, artifactType, mimeType, size,
                summary, visibility, sourceToolInvocationId, sourceStage, accessState, previewSupported,
                downloadSupported, preview, sourceType, sourceName, toolCallId, relativePath, null);
    }

    public ArtifactReplayEntry(ReplayEntryMetadata metadata, String llmInvocationId, String toolInvocationId,
                               String artifactId, String name, String artifactType, String mimeType, Long size,
                               String summary, String visibility, String sourceToolInvocationId, String sourceStage,
                               String accessState, boolean previewSupported, boolean downloadSupported,
                               ArtifactPreviewDescriptor preview, String sourceType, String sourceName,
                               String toolCallId, String relativePath, String sourceId) {
        this(metadata, llmInvocationId, toolInvocationId, artifactId, name, artifactType, mimeType, size,
                summary, visibility, sourceToolInvocationId, sourceStage, accessState, previewSupported,
                downloadSupported, preview, sourceType, sourceName, toolCallId, relativePath, sourceId, null);
    }

    public ArtifactReplayEntry(ReplayEntryMetadata metadata, String llmInvocationId, String toolInvocationId,
                               String artifactId, String name, String artifactType, String mimeType, Long size,
                               String summary, String visibility, String sourceToolInvocationId, String sourceStage,
                               String accessState, boolean previewSupported, boolean downloadSupported,
                               ArtifactPreviewDescriptor preview, String sourceType, String sourceName,
                               String toolCallId, String relativePath, String sourceId, Integer stepNo) {
        this.metadata = metadata;
        this.llmInvocationId = llmInvocationId;
        this.toolInvocationId = toolInvocationId;
        this.artifactId = artifactId;
        this.name = name;
        this.artifactType = artifactType;
        this.mimeType = mimeType;
        this.size = size;
        this.summary = summary;
        this.visibility = visibility;
        this.sourceToolInvocationId = sourceToolInvocationId;
        this.sourceStage = sourceStage;
        this.accessState = accessState;
        this.previewSupported = previewSupported;
        this.downloadSupported = downloadSupported;
        this.preview = preview;
        this.sourceType = sourceType;
        this.sourceName = sourceName;
        this.toolCallId = toolCallId;
        this.relativePath = relativePath;
        this.sourceId = sourceId;
        this.stepNo = stepNo;
    }
}
