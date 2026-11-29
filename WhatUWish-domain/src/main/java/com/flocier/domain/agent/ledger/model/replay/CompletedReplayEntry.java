package com.flocier.domain.agent.ledger.model.replay;

import lombok.Getter;

/** Run 正常完成时的唯一回放终态。 */
@Getter
public final class CompletedReplayEntry implements ReplayTimelineEntry {

    private final ReplayEntryMetadata metadata;
    private final String summary;
    private final String artifactSelection;
    /** 运行时权威主交付 ID；缺失旧记录时为 null。 */
    private final String primaryArtifactId;

    public CompletedReplayEntry(ReplayEntryMetadata metadata, String summary, String artifactSelection) {
        this(metadata, summary, artifactSelection, null);
    }

    public CompletedReplayEntry(ReplayEntryMetadata metadata, String summary, String artifactSelection,
                                String primaryArtifactId) {
        this.metadata = metadata;
        this.summary = summary;
        this.artifactSelection = artifactSelection;
        this.primaryArtifactId = primaryArtifactId;
    }
}
