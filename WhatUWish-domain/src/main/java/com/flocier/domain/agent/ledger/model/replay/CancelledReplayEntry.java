package com.flocier.domain.agent.ledger.model.replay;

import lombok.Getter;

/** Run 被用户主动停止时的唯一回放终态；不表达失败语义。 */
@Getter
public final class CancelledReplayEntry implements ReplayTimelineEntry {

    private final ReplayEntryMetadata metadata;
    private final String message;

    public CancelledReplayEntry(ReplayEntryMetadata metadata, String message) {
        this.metadata = metadata;
        this.message = message;
    }
}
