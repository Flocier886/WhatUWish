package com.flocier.domain.ledger.model.replay;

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

    public ArtifactReplayEntry(ReplayEntryMetadata metadata, String llmInvocationId, String toolInvocationId,
                               String artifactId, String name, String artifactType, String mimeType, Long size,
                               String summary, String visibility, String sourceToolInvocationId) {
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
    }
}
