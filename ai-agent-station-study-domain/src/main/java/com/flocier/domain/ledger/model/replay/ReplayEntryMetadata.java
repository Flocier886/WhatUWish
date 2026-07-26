package com.flocier.domain.ledger.model.replay;

import java.time.Instant;

/** 回放条目共有的稳定定位信息。 */
public record ReplayEntryMetadata(String eventId, int sequence, Instant occurredAt,
                                  String runId, boolean fallback) {
}
