package com.flocier.domain.ledger.model.replay;

/** 可见 artifact 的白名单元数据回放条目。 */
public record ArtifactReplayEntry(ReplayEntryMetadata metadata, String llmInvocationId,
                                  String toolInvocationId, String artifactId, String name,
                                  String artifactType, String mimeType, Long size,
                                  String summary, String visibility,
                                  String sourceToolInvocationId) implements ReplayTimelineEntry {
}
