package com.flocier.domain.ledger.model.replay;

/** Run 正常完成时的唯一回放终态。 */
public record CompletedReplayEntry(ReplayEntryMetadata metadata, String summary,
                                   String artifactSelection) implements ReplayTimelineEntry {
}
