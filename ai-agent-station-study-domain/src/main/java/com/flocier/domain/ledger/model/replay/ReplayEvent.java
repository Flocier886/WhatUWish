package com.flocier.domain.ledger.model.replay;

import lombok.Builder;
import lombok.Value;

import java.time.Instant;
import java.util.List;
import java.util.Map;

/** 只读的展示型账本投影事件，不代表重新执行工具或模型。 */
@Value
@Builder
public class ReplayEvent {
    String eventId;
    int sequence;
    ReplayEventType type;
    Instant occurredAt;
    String runId;
    String llmInvocationId;
    String toolInvocationId;
    String artifactId;
    boolean fallback;
    Map<String, Object> payload;
    List<String> artifactRefs;
}
