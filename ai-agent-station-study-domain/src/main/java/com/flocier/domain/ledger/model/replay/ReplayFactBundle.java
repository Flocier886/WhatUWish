package com.flocier.domain.ledger.model.replay;

import lombok.Builder;
import lombok.Value;

import java.util.List;

/** 一个 run 的有序展示型回放事实包。 */
@Value
@Builder
public class ReplayFactBundle {
    String sessionId;
    String runId;
    List<ReplayEvent> events;
}
