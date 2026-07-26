package com.flocier.application.agent.runtimeevent.history.dto;

import java.time.Instant;

public record RuntimeSessionSummaryDTO(String sessionId, String title, String agentId, String status,
                                       String latestQueryText, String latestSummaryText, int runCount,
                                       int finishedRunCount, int failedRunCount, Instant startedAt,
                                       Instant updatedAt, boolean historical) {
}
