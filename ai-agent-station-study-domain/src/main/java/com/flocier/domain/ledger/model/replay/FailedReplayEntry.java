package com.flocier.domain.ledger.model.replay;

/** Run 失败时的唯一回放终态。 */
public record FailedReplayEntry(ReplayEntryMetadata metadata, String errorCode,
                                String errorMessage) implements ReplayTimelineEntry {
}
